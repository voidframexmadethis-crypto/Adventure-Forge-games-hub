// Direct-to-cloud upload used by every Owner Studio uploader.
// 1. Ask the server for a Cloud Storage resumable session (authenticated).
// 2. Send the file straight from the browser to Cloud Storage, with real progress.
// 3. Resume from the last accepted byte after a dropped connection.
// 4. Ask the server to verify the file format and register the game or the media file.
// There is no application minimum or maximum file size here.
import {
  DIRECT_UPLOAD_COMPLETE_PATH,
  DIRECT_UPLOAD_INIT_PATH,
  type DirectUploadCompleteResponse,
  type DirectUploadInitResponse,
  type UploadedPublicAsset,
} from '../../shared/uploadProtocol.ts';
import type {UploadKind} from '../../shared/uploadTypes.ts';
import type {PwaBundleInfo, StudioGameRecord} from '../../shared/types.ts';

export interface DirectUploadProgress {
  percent: number;
  label: string;
}

interface DirectUploadBaseParams {
  file: File;
  /** Extra headers for the Adventure Forge API calls, for example an owner bearer token. */
  authHeaders?: Record<string, string>;
  onProgress?: (progress: DirectUploadProgress) => void;
}

export interface GamePackageUploadOptions extends DirectUploadBaseParams {
  gameId?: string;
  title?: string;
  publishNow?: boolean;
  externalStoragePath?: string;
}

export interface MediaUploadOptions extends DirectUploadBaseParams {}

export interface UploadFailure {
  ok: false;
  status: number;
  error: string;
  code?: string;
}

export type PackageUploadResult =
  | {ok: true; kind: 'package'; game: StudioGameRecord; pwaBundle: PwaBundleInfo}
  | UploadFailure;

export type MediaUploadResult =
  | {ok: true; kind: 'media'; asset: UploadedPublicAsset}
  | UploadFailure;

type InternalParams = DirectUploadBaseParams & {
  kind: UploadKind;
  gameId?: string;
  title?: string;
  publishNow?: boolean;
  externalStoragePath?: string;
};

const MAX_UPLOAD_ATTEMPTS = 4;

class SessionExpiredError extends Error {}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function emit(params: DirectUploadBaseParams, percent: number, label: string): void {
  params.onProgress?.({percent: clampPercent(percent), label});
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function readErrorBody(raw: string): {error?: string; code?: string; hint?: string} {
  try {
    const parsed = JSON.parse(raw || '{}') as {error?: string; code?: string; hint?: string};
    return parsed;
  } catch {
    return {};
  }
}

// An HTML page or empty 4xx/5xx means the request never reached the Express API
// (for example a static-only site). Say so plainly instead of blaming Cloud Storage.
function nonJsonApiFailure(method: string, path: string, res: Response, contentType: string): UploadFailure {
  const status = res.status;
  const typeLabel = contentType ? ` (${contentType})` : '';
  if (contentType.includes('text/html') || status === 404 || status === 405 || status === 501) {
    return {
      ok: false,
      status,
      code: 'API_NOT_CONNECTED',
      error: `The Adventure Forge API is not connected at this address: ${method} ${path} returned HTTP ${status}${typeLabel} instead of a JSON answer from the backend. The site served its static page. The Cloudflare proxy must send /api/* to the Express backend, and the backend needs GCS_BUCKET_NAME and a Google service account with access to the bucket.`,
    };
  }
  return {
    ok: false,
    status,
    code: 'API_BAD_RESPONSE',
    error: `The Adventure Forge API answered ${method} ${path} with HTTP ${status}${typeLabel} instead of JSON. Try again, or check the backend logs.`,
  };
}

function describeStorageError(xhr: XMLHttpRequest): string {
  const body = readErrorBody(xhr.responseText || '');
  if (body.error) return body.error;
  if (xhr.status === 403) {
    return 'Cloud Storage refused the upload. Check the bucket CORS rule for this store address.';
  }
  if (xhr.status === 412) {
    return 'Cloud Storage rejected the upload because the target already exists. Start the upload again.';
  }
  if (xhr.status === 413) {
    return 'Cloud Storage rejected the upload because it is larger than the bucket allows.';
  }
  if (xhr.status === 503) {
    return 'Cloud Storage is temporarily unavailable. Try again in a moment.';
  }
  return `Cloud Storage returned status ${xhr.status}.`;
}

async function requestUploadSession(
  params: InternalParams,
): Promise<{ok: true; session: DirectUploadInitResponse} | {ok: false; failure: UploadFailure}> {
  let res: Response;
  try {
    res = await fetch(DIRECT_UPLOAD_INIT_PATH, {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...(params.authHeaders || {})},
      body: JSON.stringify({
        filename: params.file.name,
        sizeBytes: params.file.size,
        kind: params.kind,
        gameId: params.gameId || '',
        title: params.title || '',
        publish: Boolean(params.publishNow),
        externalStoragePath: params.externalStoragePath || '',
      }),
    });
  } catch {
    return {
      ok: false,
      failure: {
        ok: false,
        status: 0,
        error: 'The upload could not start because the server could not be reached.',
        code: 'NETWORK_ERROR',
      },
    };
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const raw = await res.text();
  if (!contentType.includes('application/json')) {
    return {ok: false, failure: nonJsonApiFailure('POST', DIRECT_UPLOAD_INIT_PATH, res, contentType)};
  }
  const body = readErrorBody(raw) as Partial<DirectUploadInitResponse> & {
    error?: string;
    hint?: string;
    code?: string;
  };
  if (!res.ok || !body.sessionUrl || !body.uploadId) {
    const message = body.error
      ? body.hint && !body.error.includes(body.hint)
        ? `${body.error} ${body.hint}`
        : body.error
      : 'The cloud upload session could not be created. The backend did not say why; check the backend logs.';
    return {
      ok: false,
      failure: {
        ok: false,
        status: res.status,
        error: message,
        code: body.code || (res.status === 401 ? 'STUDIO_AUTH_REQUIRED' : 'UPLOAD_SESSION_FAILED'),
      },
    };
  }
  return {ok: true, session: body as DirectUploadInitResponse};
}

function sendFileBytes(opts: {
  sessionUrl: string;
  contentType: string;
  file: File;
  offset: number;
  onLoaded: (absoluteBytes: number) => void;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const total = opts.file.size;
    if (total <= 0) {
      reject(new Error('The selected file is empty (0 bytes).'));
      return;
    }
    const chunk = opts.offset > 0 ? opts.file.slice(opts.offset) : opts.file;
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', opts.sessionUrl);
    xhr.setRequestHeader('Content-Type', opts.contentType || 'application/octet-stream');
    xhr.setRequestHeader('Content-Range', `bytes ${opts.offset}-${total - 1}/${total}`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        opts.onLoaded(opts.offset + event.loaded);
      }
    };
    xhr.onload = () => {
      if (xhr.status === 200 || xhr.status === 201 || xhr.status === 204) {
        resolve();
        return;
      }
      if (xhr.status === 404 || xhr.status === 410 || xhr.status === 499) {
        reject(new SessionExpiredError('The cloud upload session expired.'));
        return;
      }
      if (xhr.status === 308) {
        reject(new Error('The cloud upload paused before it finished.'));
        return;
      }
      reject(new Error(describeStorageError(xhr)));
    };
    xhr.onerror = () => reject(new Error('The connection to Cloud Storage failed.'));
    xhr.ontimeout = () => reject(new Error('The upload connection timed out.'));
    xhr.onabort = () => reject(new Error('The upload was cancelled.'));
    xhr.send(chunk);
  });
}

// Asks Cloud Storage how many bytes it already holds for this session.
function queryUploadPosition(
  sessionUrl: string,
  total: number,
): Promise<{kind: 'offset'; offset: number} | {kind: 'complete'} | {kind: 'expired'}> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', sessionUrl);
    xhr.setRequestHeader('Content-Range', `bytes */${total}`);
    xhr.onload = () => {
      if (xhr.status === 200 || xhr.status === 201) {
        resolve({kind: 'complete'});
        return;
      }
      if (xhr.status === 308) {
        // Range is exposed by the bucket CORS rule; without it the upload restarts at zero.
        const range = xhr.getResponseHeader('Range');
        const match = range ? /bytes=0-(\d+)/i.exec(range) : null;
        resolve({kind: 'offset', offset: match ? Number(match[1]) + 1 : 0});
        return;
      }
      if (xhr.status === 404 || xhr.status === 410 || xhr.status === 499) {
        resolve({kind: 'expired'});
        return;
      }
      resolve({kind: 'offset', offset: 0});
    };
    xhr.onerror = () => resolve({kind: 'offset', offset: 0});
    xhr.send();
  });
}

async function runDirectUpload(
  params: InternalParams,
): Promise<{ok: true; response: DirectUploadCompleteResponse} | UploadFailure> {
  const {file} = params;
  if (file.size === 0) {
    return {
      ok: false,
      status: 400,
      error: 'The file is empty (0 bytes). Choose a file that contains data.',
      code: 'EMPTY_FILE',
    };
  }

  emit(params, 1, 'Starting the cloud upload...');
  const started = await requestUploadSession(params);
  if (!started.ok) return started.failure;

  const session = started.session;
  const contentType = session.contentType || 'application/octet-stream';

  let offset = 0;
  let uploaded = false;
  let lastError = '';

  for (let attempt = 1; attempt <= MAX_UPLOAD_ATTEMPTS; attempt++) {
    if (attempt > 1) {
      emit(
        params,
        (offset / file.size) * 100,
        `Reconnecting to the cloud upload (attempt ${attempt} of ${MAX_UPLOAD_ATTEMPTS})...`,
      );
      await delay(700 * (attempt - 1));
      const position = await queryUploadPosition(session.sessionUrl, file.size);
      if (position.kind === 'expired') {
        return {
          ok: false,
          status: 410,
          error: 'The cloud upload session expired. Start the upload again.',
          code: 'UPLOAD_SESSION_EXPIRED',
        };
      }
      if (position.kind === 'complete') {
        uploaded = true;
        break;
      }
      offset = position.offset;
    }

    try {
      await sendFileBytes({
        sessionUrl: session.sessionUrl,
        contentType,
        file,
        offset,
        onLoaded: (absoluteBytes) => {
          emit(params, (absoluteBytes / file.size) * 100, `Uploading ${file.name}...`);
        },
      });
      uploaded = true;
      break;
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        return {
          ok: false,
          status: 410,
          error: 'The cloud upload session expired. Start the upload again.',
          code: 'UPLOAD_SESSION_EXPIRED',
        };
      }
      lastError = err instanceof Error ? err.message : 'Network error during the upload.';
    }
  }

  if (!uploaded) {
    return {
      ok: false,
      status: 0,
      error: `The upload stopped before it finished. ${lastError} Keep this page open and try again.`,
      code: 'UPLOAD_INTERRUPTED',
    };
  }

  emit(params, 99, 'Verifying the file on the server...');
  let res: Response;
  try {
    res = await fetch(DIRECT_UPLOAD_COMPLETE_PATH, {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json', ...(params.authHeaders || {})},
      body: JSON.stringify({uploadId: session.uploadId}),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      error:
        'The file reached Cloud Storage, but the server could not confirm it. Try the upload again.',
      code: 'NETWORK_ERROR',
    };
  }

  const completeType = (res.headers.get('content-type') || '').toLowerCase();
  const raw = await res.text();
  if (!completeType.includes('application/json')) {
    return nonJsonApiFailure('POST', DIRECT_UPLOAD_COMPLETE_PATH, res, completeType);
  }
  const body = readErrorBody(raw) as Partial<DirectUploadCompleteResponse> & {
    error?: string;
    hint?: string;
    code?: string;
  };
  if (!res.ok || !body) {
    const message = body.error || 'The file was uploaded but could not be verified. Try again or choose a different file.';
    return {
      ok: false,
      status: res.status,
      error: body.hint && !message.includes(body.hint) ? `${message} ${body.hint}` : message,
      code: body.code || 'UPLOAD_COMPLETION_FAILED',
    };
  }
  if (body.kind === 'media' && (body as Partial<{asset?: UploadedPublicAsset}>).asset) {
    return {ok: true, response: body as DirectUploadCompleteResponse};
  }
  if (
    body.kind === 'package' &&
    (body as Partial<{game?: StudioGameRecord}>).game &&
    (body as Partial<{pwaBundle?: PwaBundleInfo}>).pwaBundle
  ) {
    return {ok: true, response: body as DirectUploadCompleteResponse};
  }
  return {
    ok: false,
    status: res.status,
    error: body.error || 'The file was uploaded but could not be verified. Try again.',
    code: body.code || 'UPLOAD_COMPLETION_FAILED',
  };
}

// Uploads a game ZIP package, HTML game, or other supported game file and registers it.
export async function uploadGamePackageDirect(
  params: GamePackageUploadOptions,
): Promise<PackageUploadResult> {
  const result = await runDirectUpload({...params, kind: 'package'});
  if (!result.ok) return result;
  const response = result.response;
  if (response.kind !== 'package') {
    return {ok: false, status: 500, error: 'Unexpected upload response.', code: 'UPLOAD_RESPONSE_MISMATCH'};
  }
  emit(params, 100, 'Game file verified and registered');
  return {ok: true, kind: 'package', game: response.game, pwaBundle: response.pwaBundle};
}

// Uploads public storefront media (cover art, banner, screenshot, audio or video).
export async function uploadMediaFileDirect(
  params: MediaUploadOptions,
): Promise<MediaUploadResult> {
  const result = await runDirectUpload({...params, kind: 'media'});
  if (!result.ok) return result;
  const response = result.response;
  if (response.kind !== 'media') {
    return {ok: false, status: 500, error: 'Unexpected upload response.', code: 'UPLOAD_RESPONSE_MISMATCH'};
  }
  emit(params, 100, 'Media file verified');
  return {ok: true, kind: 'media', asset: response.asset};
}
