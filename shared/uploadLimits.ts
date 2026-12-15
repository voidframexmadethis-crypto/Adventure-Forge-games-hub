// Game package size policy for Owner Studio ZIP uploads.
// Defaults: ZIP releases from 500 MB up to 25 TB.
// The server can override both bounds with STUDIO_MIN_ZIP_BYTES and STUDIO_MAX_ZIP_BYTES
// and sends the active policy to the browser, so the two sides never disagree.
export const MIN_ZIP_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_ZIP_BYTES = 25 * 1024 ** 4; // 25 TiB (about 27.5 TB)
export const MIN_ZIP_LABEL = '500 MB';
export const MAX_ZIP_LABEL = '25 TB';
export const MAX_ZIP_UNCOMPRESSED_BYTES = MAX_ZIP_BYTES;
export const MAX_ZIP_ENTRIES = 200000;

// Guard rails that protect the service from malicious or broken archives.
export const MAX_ZIP_CENTRAL_DIRECTORY_BYTES = 64 * 1024 * 1024;
export const MAX_ZIP_ENTRY_NAME_CHARS = 4096;
export const MAX_PACKAGE_MANIFEST_BYTES = 2 * 1024 * 1024;
export const MAX_PACKAGE_COVER_BYTES = 8 * 1024 * 1024;

export interface ZipSizePolicy {
  minBytes: number;
  maxBytes: number;
  minLabel: string;
  maxLabel: string;
}

export const DEFAULT_ZIP_POLICY: ZipSizePolicy = {
  minBytes: MIN_ZIP_BYTES,
  maxBytes: MAX_ZIP_BYTES,
  minLabel: MIN_ZIP_LABEL,
  maxLabel: MAX_ZIP_LABEL,
};

function trimZeros(value: number, digits: number): string {
  return value.toFixed(digits).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

export function formatZipBytes(bytes: number): string {
  if (bytes >= 1024 ** 4) return `${trimZeros(bytes / 1024 ** 4, 2)} TB`;
  if (bytes >= 1024 ** 3) return `${trimZeros(bytes / 1024 ** 3, 2)} GB`;
  if (bytes >= 1024 ** 2) return `${trimZeros(bytes / (1024 * 1024), 1)} MB`;
  if (bytes >= 1024) return `${trimZeros(bytes / 1024, 1)} KB`;
  return `${Math.max(0, Math.round(bytes))} B`;
}

export function zipSizeError(
  bytes: number,
  policy: ZipSizePolicy = DEFAULT_ZIP_POLICY,
): string | null {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return 'The file size could not be read. Choose the ZIP package again.';
  }
  if (bytes > policy.maxBytes) {
    return `ZIP package is too large. Maximum size is ${policy.maxLabel}. This file is ${formatZipBytes(bytes)}.`;
  }
  if (bytes < policy.minBytes) {
    return `ZIP package is too small. Minimum size is ${policy.minLabel}. This file is ${formatZipBytes(bytes)}.`;
  }
  return null;
}
