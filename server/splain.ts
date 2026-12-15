// Server-side client for the Splain API.
// Creates a narrated explainer from a question. The input accepts no files,
// so project files and customer data are never part of the request payload.
const SPLAIN_API_BASE = 'https://splain.it/api/v1';

export const SPLAIN_MAX_QUESTION_LENGTH = 12_000;

export type SplainAudience = 'restricted' | 'org' | 'public';
export type SplainOrientation = 'landscape' | 'portrait';
export type SplainStatus = 'generating' | 'ready' | 'failed';

export interface SplainExplainerInput {
  question: string;
  audience?: SplainAudience;
  language?: string;
  length?: number;
  orientation?: SplainOrientation;
  watermark?: boolean;
}

export interface SplainExplainer {
  id: string;
  url: string;
  status: SplainStatus;
  error: string | null;
  title: string | null;
  embed_code: string | null;
}

export class SplainApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'SplainApiError';
    this.status = status;
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireKey(apiKey: string): string {
  const key = apiKey.trim();
  if (!key) {
    throw new SplainApiError('Set SPLAIN_API_KEY before calling Splain.', 503, 'missing_api_key');
  }
  return key;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function errorFromResponse(status: number, payload: unknown): SplainApiError {
  const detail = isRecord(payload) && isRecord(payload.error) ? payload.error : null;
  const code = detail && typeof detail.code === 'string' ? detail.code : `http_${status}`;
  const message =
    detail && typeof detail.message === 'string'
      ? detail.message
      : `Splain API returned HTTP ${status}.`;
  return new SplainApiError(message, status, code);
}

function parseExplainer(payload: unknown): SplainExplainer | null {
  if (!isRecord(payload)) return null;
  const {id, url, status} = payload;
  if (typeof id !== 'string' || !id || typeof url !== 'string' || !url) return null;
  if (status !== 'generating' && status !== 'ready' && status !== 'failed') return null;
  return {
    id,
    url,
    status,
    error: typeof payload.error === 'string' ? payload.error : null,
    title: typeof payload.title === 'string' ? payload.title : null,
    embed_code: typeof payload.embed_code === 'string' ? payload.embed_code : null,
  };
}

async function splainFetch(apiKey: string, path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${SPLAIN_API_BASE}${path}`, init);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'network error';
    throw new SplainApiError(`Could not reach Splain: ${reason}`, 0, 'network_error');
  }
  if (!response.ok) {
    throw errorFromResponse(response.status, await readJson(response));
  }
  return response;
}

// Creates one narrated explainer from a question. It never accepts files.
export async function createSplainExplainer(
  apiKey: string,
  input: SplainExplainerInput,
  options: {idempotencyKey?: string} = {},
): Promise<SplainExplainer> {
  const key = requireKey(apiKey);
  const question = input.question.trim();
  if (!question) {
    throw new SplainApiError('A question is required.', 400, 'invalid_question');
  }
  if (question.length > SPLAIN_MAX_QUESTION_LENGTH) {
    throw new SplainApiError(
      `The question must be at most ${SPLAIN_MAX_QUESTION_LENGTH} characters.`,
      400,
      'invalid_question',
    );
  }

  const payload: Record<string, string | number | boolean> = {question};
  if (input.audience !== undefined) payload.audience = input.audience;
  if (input.language !== undefined) payload.language = input.language;
  if (input.length !== undefined) payload.length = input.length;
  if (input.orientation !== undefined) payload.orientation = input.orientation;
  if (input.watermark !== undefined) payload.watermark = input.watermark;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'Idempotency-Key': options.idempotencyKey || crypto.randomUUID(),
  };

  const response = await splainFetch(key, '/explainers', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const explainer = parseExplainer(await readJson(response));
  if (!explainer) {
    throw new SplainApiError('Splain returned an unexpected response.', 502, 'invalid_response');
  }
  return explainer;
}

// Reads an explainer so callers can wait for its status to become ready or failed.
export async function getSplainExplainer(apiKey: string, id: string): Promise<SplainExplainer> {
  const key = requireKey(apiKey);
  const explainerId = id.trim();
  if (!explainerId) {
    throw new SplainApiError('An explainer id is required.', 400, 'invalid_id');
  }
  const response = await splainFetch(key, `/explainers/${encodeURIComponent(explainerId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
    },
  });
  const explainer = parseExplainer(await readJson(response));
  if (!explainer) {
    throw new SplainApiError('Splain returned an unexpected response.', 502, 'invalid_response');
  }
  return explainer;
}

export async function waitForSplainExplainer(
  apiKey: string,
  id: string,
  options: {timeoutMs?: number; intervalMs?: number} = {},
): Promise<SplainExplainer> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const intervalMs = options.intervalMs ?? 5_000;
  const deadline = Date.now() + timeoutMs;
  let explainer = await getSplainExplainer(apiKey, id);
  while (explainer.status === 'generating' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    explainer = await getSplainExplainer(apiKey, id);
  }
  return explainer;
}
