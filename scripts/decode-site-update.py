#!/usr/bin/env python3
"""Decode and merge an Owner Studio site update zip into public/."""

import base64
import datetime
import json
import pathlib
import sys


def _load_json(path: pathlib.Path, fallback):
    if not path.exists():
        return fallback
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except json.JSONDecodeError as exc:
        raise SystemExit(f'Invalid JSON in {path}: {exc}') from exc


def _merged_items(existing, incoming, list_key, keep_item):
    merged = {}
    for source in (existing, incoming):
        if not isinstance(source, dict):
            continue
        items = source.get(list_key)
        if not isinstance(items, list):
            continue
        for item in items:
            if not isinstance(item, dict):
                continue
            item_id = str(item.get('id') or '').strip()
            if not item_id or not keep_item(item):
                continue
            # Existing order is kept; incoming entries override by id and new
            # entries are appended. Existing items with other ids are preserved.
            merged[item_id] = item
    return merged


def merge_public_data(root: pathlib.Path, update_dir: pathlib.Path) -> None:
    now = (
        datetime.datetime.now(datetime.timezone.utc)
        .isoformat()
        .replace('+00:00', 'Z')
    )

    existing_catalog_path = root / 'public/catalog.json'
    incoming_catalog_path = update_dir / 'public/catalog.json'
    existing_catalog = _load_json(existing_catalog_path, {'version': 1, 'games': []})
    incoming_catalog = (
        _load_json(incoming_catalog_path, {'version': 1, 'games': []})
        if incoming_catalog_path.exists()
        else None
    )
    if incoming_catalog is not None or existing_catalog_path.exists():
        games = _merged_items(
            existing_catalog,
            incoming_catalog or {},
            'games',
            lambda game: game.get('status') != 'draft',
        )
        catalog = {'version': 1, 'generatedAt': now, 'games': list(games.values())}
        existing_catalog_path.parent.mkdir(parents=True, exist_ok=True)
        existing_catalog_path.write_text(
            json.dumps(catalog, indent=2) + '\n', encoding='utf-8'
        )
        print(f'Merged catalog: {len(games)} public game(s).')

    existing_releases_path = root / 'public/releases.json'
    incoming_releases_path = update_dir / 'public/releases.json'
    existing_releases = _load_json(existing_releases_path, {'version': 1, 'releases': []})
    incoming_releases = (
        _load_json(incoming_releases_path, {'version': 1, 'releases': []})
        if incoming_releases_path.exists()
        else None
    )
    if incoming_releases is not None or existing_releases_path.exists():
        releases = _merged_items(
            existing_releases,
            incoming_releases or {},
            'releases',
            lambda release: release.get('status') == 'published',
        )
        releases_doc = {
            'version': 1,
            'generatedAt': now,
            'releases': list(releases.values()),
        }
        existing_releases_path.parent.mkdir(parents=True, exist_ok=True)
        existing_releases_path.write_text(
            json.dumps(releases_doc, indent=2) + '\n', encoding='utf-8'
        )
        print(f'Merged releases: {len(releases)} published release(s).')


def decode_manifest(root: pathlib.Path, update_dir: pathlib.Path) -> None:
    manifest_path = update_dir / 'encoded-manifest.json'
    if not manifest_path.exists():
        print('No encoded-manifest.json in update. Skipping upload decoding.')
        return

    manifest = _load_json(manifest_path, {})
    files = manifest.get('files')
    if not isinstance(files, list):
        raise SystemExit('Invalid encoded manifest: missing files list.')

    for item in files:
        if not isinstance(item, dict):
            raise SystemExit('Invalid encoded manifest entry.')
        rel = pathlib.Path(str(item.get('path', '')))
        if (
            rel.is_absolute()
            or '..' in rel.parts
            or not rel.parts
            or rel.parts[0] != 'public'
        ):
            raise SystemExit(f'Unsafe file path in manifest: {rel}')
        b64_rel = pathlib.Path(str(item.get('base64', '')))
        b85_rel = pathlib.Path(str(item.get('base85', '')))
        for enc_rel in (b64_rel, b85_rel):
            if (
                enc_rel.is_absolute()
                or '..' in enc_rel.parts
                or not enc_rel.parts
                or enc_rel.parts[0] != 'encoded'
            ):
                raise SystemExit(f'Unsafe encoded path in manifest: {enc_rel}')

        b64_text = (update_dir / b64_rel).read_text(encoding='ascii')
        b85_text = (update_dir / b85_rel).read_text(encoding='ascii')
        decoded_b64 = base64.b64decode(b64_text, validate=True)
        decoded_b85 = base64.b85decode(b85_text)
        if decoded_b64 != decoded_b85:
            raise SystemExit(f'Base64 and Base85 data differ for {rel}.')
        expected_size = item.get('sizeBytes')
        if isinstance(expected_size, int) and len(decoded_b64) != expected_size:
            raise SystemExit(f'Decoded size mismatch for {rel}.')

        dest = root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(decoded_b64)
        print(f'Decoded {rel} ({len(decoded_b64)} bytes)')


def main() -> int:
    root = pathlib.Path('.')
    update_dir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else root
    decode_manifest(root, update_dir)
    merge_public_data(root, update_dir)
    return 0


if __name__ == '__main__':
    sys.exit(main())
