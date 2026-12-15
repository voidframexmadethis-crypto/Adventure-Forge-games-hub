// Contract for the direct-to-cloud file upload used by every Owner Studio uploader.
// The browser asks the server for a Cloud Storage resumable session, uploads the file
// straight to Cloud Storage, then asks the server to verify it.
import type {PwaBundleInfo, StudioGameRecord} from './types.ts';
import type {UploadKind} from './uploadTypes.ts';

export const DIRECT_UPLOAD_INIT_PATH = '/api/studio/files/init';
export const DIRECT_UPLOAD_COMPLETE_PATH = '/api/studio/files/complete';

// Abandoned uploads are cancelled and deleted after this window.
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_ACTIVE_UPLOADS_PER_OWNER = 10;

export interface DirectUploadInitRequest {
  filename: string;
  sizeBytes: number;
  /** package = game file or game ZIP package; media = public storefront media. */
  kind?: UploadKind;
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
  kind: UploadKind;
  contentType: string;
}

export interface DirectUploadCompleteRequest {
  uploadId: string;
}

export interface DirectUploadChecksums {
  bucketName: string;
  objectKey: string;
  sizeBytes: number;
  generation: string;
  crc32c: string;
  md5Hash: string;
}

export interface DirectUploadPackageResponse {
  kind: 'package';
  game: StudioGameRecord;
  pwaBundle: PwaBundleInfo;
  upload: DirectUploadChecksums;
}

export interface UploadedPublicAsset {
  url: string;
  originalName: string;
  sizeBytes: number;
  contentType: string;
  gcsObjectKey: string;
  crc32c: string;
  md5Hash: string;
}

export interface DirectUploadMediaResponse {
  kind: 'media';
  asset: UploadedPublicAsset;
  upload: DirectUploadChecksums;
}

export type DirectUploadCompleteResponse = DirectUploadPackageResponse | DirectUploadMediaResponse;

export interface DirectUploadErrorResponse {
  error: string;
  code?: string;
}
