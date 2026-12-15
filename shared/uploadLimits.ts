// Game package size policy for Owner Studio ZIP uploads.
// The store accepts ZIP releases from 500 MB up to 25 TB.
export const MIN_ZIP_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_ZIP_BYTES = 25 * 1024 ** 4; // 25 TiB (about 27.5 TB)
export const MIN_ZIP_LABEL = '500 MB';
export const MAX_ZIP_LABEL = '25 TB';
export const MAX_ZIP_UNCOMPRESSED_BYTES = MAX_ZIP_BYTES;
export const MAX_ZIP_ENTRIES = 200000;

export function formatZipBytes(bytes: number): string {
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(2)} TB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function zipSizeError(bytes: number): string | null {
  if (bytes > MAX_ZIP_BYTES) {
    return `ZIP package is too large. Maximum size is ${MAX_ZIP_LABEL}. This file is ${formatZipBytes(bytes)}.`;
  }
  if (bytes < MIN_ZIP_BYTES) {
    return `ZIP package is too small. Minimum size is ${MIN_ZIP_LABEL}. This file is ${formatZipBytes(bytes)}.`;
  }
  return null;
}
