#!/usr/bin/env python3
"""Decode Base64 and Base85 files from an Owner Studio site update zip."""

import base64
import json
import pathlib
import sys


def main() -> int:
    root = pathlib.Path('.')
    manifest_path = root / 'encoded-manifest.json'
    if not manifest_path.exists():
        print('No encoded-manifest.json found. Nothing to decode.')
        return 0

    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    files = manifest.get('files')
    if not isinstance(files, list):
        raise SystemExit('Invalid encoded manifest: missing files list.')

    for item in files:
        if not isinstance(item, dict):
            raise SystemExit('Invalid encoded manifest entry.')
        rel = pathlib.Path(str(item.get('path', '')))
        if rel.is_absolute() or '..' in rel.parts or not rel.parts or rel.parts[0] != 'public':
            raise SystemExit(f'Unsafe file path in manifest: {rel}')
        b64_rel = pathlib.Path(str(item.get('base64', '')))
        b85_rel = pathlib.Path(str(item.get('base85', '')))
        for enc_rel in (b64_rel, b85_rel):
            if enc_rel.is_absolute() or '..' in enc_rel.parts or not enc_rel.parts or enc_rel.parts[0] != 'encoded':
                raise SystemExit(f'Unsafe encoded path in manifest: {enc_rel}')

        b64_text = (root / b64_rel).read_text(encoding='ascii')
        b85_text = (root / b85_rel).read_text(encoding='ascii')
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

    return 0


if __name__ == '__main__':
    sys.exit(main())
