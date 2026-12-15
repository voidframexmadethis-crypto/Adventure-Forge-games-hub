// Protocol types for the first-party Adventure Forge storage engine.
export type StoredUploadKind = 'package' | 'media';

export interface StoredFileRecord {
  sha256: string;
  sizeBytes: number;
  fileName: string;
  contentType: string;
  kind: StoredUploadKind;
  createdAt: string;
  storageKey: string;
  downloadUrl: string;
  duplicate?: boolean;
}

export interface UploadPartInfo {
  partNumber: number;
  sizeBytes: number;
  sha256: string;
  receivedAt: string;
}

export interface UploadSessionStatus {
  uploadId: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  kind: StoredUploadKind;
  chunkSizeBytes: number;
  totalParts: number;
  uploadedBytes: number;
  receivedParts: UploadPartInfo[];
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  status: 'uploading' | 'completed';
  file?: StoredFileRecord;
}

export interface UploadPartResponse {
  uploadId: string;
  partNumber: number;
  sizeBytes: number;
  sha256: string;
  uploadedBytes: number;
  receivedPartsCount: number;
  totalParts: number;
}

export interface StorageDiskInfo {
  totalBytes: number | null;
  freeBytes: number | null;
}

export interface PublicationRecord {
  key: string;
  verifiedAt: string;
  fingerprint: string;
}

export interface StorageHealth {
  ok: boolean;
  storageLabel: string;
  chunkSizeBytes: number;
  maxUploadBytes: null;
  filesCount: number;
  totalBytes: number;
  gamesCount: number;
  releasesCount: number;
  pendingUploads: number;
  pendingUploadBytes: number;
  disk: StorageDiskInfo;
}

export interface StorageIntegrityIssue {
  sha256?: string;
  path?: string;
  error: string;
}

export interface StorageIntegrityResult {
  ok: boolean;
  checkedFiles: number;
  errors: StorageIntegrityIssue[];
  checkedAt: string;
}

export interface StoragePublishResult {
  ok: boolean;
  includedGames: number;
  includedReleases: number;
  referencedFiles: number;
  missingFiles: string[];
  publishedAt: string;
}

export class StorageApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'StorageApiError';
    this.status = status;
    this.code = code;
  }
}
