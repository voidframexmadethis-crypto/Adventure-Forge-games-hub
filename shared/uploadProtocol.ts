// Shared public asset shape returned by the first-party storage upload client.
// Resumable transfer types live in shared/storageTypes.ts.
export interface UploadedPublicAsset {
  url: string;
  originalName: string;
  sizeBytes: number;
  contentType: string;
  gcsObjectKey: string;
  crc32c: string;
  md5Hash: string;
}
