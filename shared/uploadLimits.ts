// Owner Studio upload guards.
// There is no application-level minimum or maximum file size. Size limits come from
// the storage provider and the configured infrastructure. These constants only protect
// the ZIP inspector from hostile archives and cap how much it decompresses.
export const MAX_ZIP_UNCOMPRESSED_BYTES = 25 * 1024 ** 4; // configurable with STUDIO_MAX_UNCOMPRESSED_BYTES
export const MAX_ZIP_ENTRIES = 200000;
export const MAX_ZIP_CENTRAL_DIRECTORY_BYTES = 64 * 1024 * 1024;
export const MAX_ZIP_ENTRY_NAME_CHARS = 4096;
export const MAX_PACKAGE_MANIFEST_BYTES = 2 * 1024 * 1024;
export const MAX_PACKAGE_COVER_BYTES = 8 * 1024 * 1024;

// The first bytes of every file are read to verify its real format.
export const FILE_SIGNATURE_SAMPLE_BYTES = 64 * 1024;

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
