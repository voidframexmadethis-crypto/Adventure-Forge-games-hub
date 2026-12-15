// Worker for the Adventure Forge static site and optional Splain explainer API.
// There is no hosted persistent storage or file upload route.
import {
  createSplainExplainer,
  SplainApiError,
  SPLAIN_MAX_QUESTION_LENGTH,
} from '../server/splain.ts';

export {StorageDurableObject} from './storageDo.ts';

interface StaticAssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface StorageNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): {fetch(input: Request | string, init?: RequestInit): Promise<Response>};
}

interface WorkerEnv {
  ASSETS: StaticAssetsBinding;
  STORAGE_LIBRARY?: StorageNamespaceLike;
  APP_ORIGIN?: string;
  SPLAIN_API_KEY?: string;
}

function json(status: number, body: unknown, cache = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
    },
  });
}

async function readJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

function isSameOriginRequest(request: Request, env: WorkerEnv): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  try {
    const requestOrigin = new URL(request.url).origin;
    const incoming = new URL(origin).origin;
    if (incoming === requestOrigin) return true;
    if (env.APP_ORIGIN) {
      try {
        return incoming === new URL(env.APP_ORIGIN).origin;
      } catch {
        return false;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/studio/explainers' && request.method === 'POST') {
    if (!isSameOriginRequest(request, env)) {
      return json(403, {
        code: 'BAD_ORIGIN',
        error: 'State-changing requests must come from this site.',
      });
    }
    if (!env.SPLAIN_API_KEY) {
      return json(503, {
        code: 'SPLAIN_KEY_NOT_CONFIGURED',
        error: 'Set SPLAIN_API_KEY as a secret before creating explainer videos.',
      });
    }
    const body = await readJsonBody<{question?: unknown}>(request);
    const question = body && typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) {
      return json(400, {code: 'INVALID_QUESTION', error: 'Expected a JSON body with a question string.'});
    }
    if (question.length > SPLAIN_MAX_QUESTION_LENGTH) {
      return json(400, {
        code: 'QUESTION_TOO_LONG',
        error: `The question must be at most ${SPLAIN_MAX_QUESTION_LENGTH} characters.`,
      });
    }
    try {
      const explainer = await createSplainExplainer(env.SPLAIN_API_KEY, {
        question,
        audience: 'public',
      });
      return json(201, explainer);
    } catch (err) {
      if (err instanceof SplainApiError) {
        return json(502, {
          code: 'SPLAIN_REQUEST_FAILED',
          error: err.message,
          splainStatus: err.status,
          splainCode: err.code,
        });
      }
      throw err;
    }
  }

  if (path === '/api/storage' || path.startsWith('/api/storage/')) {
    const id = env.STORAGE_LIBRARY?.idFromName('library');
    if (!env.STORAGE_LIBRARY || !id) {
      return json(503, {
        code: 'STORAGE_BINDING_MISSING',
        error:
          'Adventure Forge Storage is not bound to this Cloudflare Worker. Add the SQLite-backed Durable Object binding STORAGE_LIBRARY and redeploy.',
      });
    }
    const stub = env.STORAGE_LIBRARY.get(id);
    const forwarded = new URL(request.url);
    forwarded.pathname = path.slice('/api/storage'.length) || '/health';
    return stub.fetch(new Request(forwarded.toString(), request));
  }

  if (path.startsWith('/api/')) {
    return json(404, {code: 'API_NOT_FOUND', error: 'API route not found.'});
  }

  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (!env || !env.ASSETS) {
      return new Response('Static assets are not bound.', {status: 500});
    }
    try {
      return await handleRequest(request, env);
    } catch (err) {
      return json(500, {
        code: 'WORKER_ERROR',
        error: err instanceof Error ? err.message : 'Unexpected Worker error.',
      });
    }
  },
};
