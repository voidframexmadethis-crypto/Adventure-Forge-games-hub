// Contract for the direct-to-cloud game package upload.
// The browser asks the server for a Cloud Storage resumable session, uploads the ZIP
// straight to Cloud Storage, then asks the server to verify and register the package.
import type {PwaBundleInfo, StudioGameRecord} from './types.ts';
import type {ZipSizePolicy} from './uploadLimits.ts';

export const DIRECT_UPLOAD_INIT_PATH = '/api/studio/pwa-upload/init';
export const DIRECT_UPLOAD_COMPLETE_PATH = '/api/studio/pwa-upload/complete';

// Abandoned uploads are cancelled and deleted after this window.
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_ACTIVE_UPLOADS_PER_OWNER = 3;

export interface DirectUploadInitRequest {
  filename: string;
  sizeBytes: number;
  gameId?: string;
  title?: string;
  publish?: boolean;
  externalStoragePath?: string;
}

export interface DirectUploadInitResponse {
  uploadId: string;
  /** Sensitive: a resumable session URL is a temporary write credential. Never log it. */
  sessionUrl: string;
  bucketName: string;
  objectKey: string;
  expiresAt: string;
  policy: ZipSizePolicy;
}

export interface DirectUploadCompleteRequest {
  uploadId: string;
}

export interface DirectUploadCompleteResponse {
  game: StudioGameRecord;
  pwaBundle: PwaBundleInfo;
  upload: {
    bucketName: string;
    objectKey: string;
    sizeBytes: number;
    generation: string;
    crc32c: string;
    md5Hash: string;
  };
}

export interface DirectUploadErrorResponse {
  error: string;
  code?: string;
}
