// API bridge for the Cloudflare deployment (Worker and Pages Functions).
//
// The storefront is static files. Every /api/* request (and /uploads/* media
// request) must reach the Express backend that holds the Google Cloud
// credentials and creates the Cloud Storage resumable upload sessions.
//
// The bridge never answers with an HTML page or an empty body: if the backend
// is missing or unreachable, it returns JSON with a code and an actionable hint.

export interface ApiBridgeEnv {
  BACKEND_ORIGIN?: string;
}

export interface ProxyOptions {
  /** /uploads redirects to a signed Cloud Storage URL, so external redirects are allowed there. */
  allowRedirect?: boolean;
}

export function resolveBackendOrigin(env: ApiBridgeEnv | undefined): string | null {
  const raw = (env?.BACKEND_ORIGIN || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function jsonError(status: number, code: string, error: string, hint: string): Response {
  return new Response(JSON.stringify({code, error: `${error} ${hint}`, hint}), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function proxyApiRequest(
  request: Request,
  env: ApiBridgeEnv | undefined,
  options: ProxyOptions = {},
): Promise<Response> {
  const origin = resolveBackendOrigin(env);
  if (!origin) {
    return jsonError(
      502,
      'API_BACKEND_NOT_CONFIGURED',
      'The Adventure Forge API backend is not connected to this site: BACKEND_ORIGIN is not set on the Cloudflare deployment.',
      'Set BACKEND_ORIGIN to the Express backend base URL (for example https://<cloud-run-service>.<region>.run.app) in the Cloudflare Worker settings, then redeploy.',
    );
  }

  const incomingUrl = new URL(request.url);
  const upstreamUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, origin);
  const headers = new Headers(request.headers);
  headers.set('x-forwarded-host', incomingUrl.host);
  headers.set('x-forwarded-proto', incomingUrl.protocol.slice(0, -1));
  headers.delete('host');

  const method = request.method.toUpperCase();
  const init: RequestInit = {method, headers, redirect: 'manual', cache: 'no-store'};
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = request.body;
  }

  let upstream: Response;
  try {
    upstream = await fetch(new Request(upstreamUrl.toString(), init));
  } catch (err) {
    return jsonError(
      502,
      'API_BACKEND_UNREACHABLE',
      `The Cloudflare site could not reach the API backend at ${origin}.`,
      `Check that the backend service is running and that BACKEND_ORIGIN is correct. (${err instanceof Error ? err.message : 'network error'})`,
    );
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get('location') || '';
    let target: URL | null = null;
    try {
      target = location ? new URL(location, upstreamUrl) : null;
    } catch {
      target = null;
    }
    const externalSignedUrl = Boolean(target && target.origin !== origin);
    if (!options.allowRedirect || !externalSignedUrl) {
      return jsonError(
        502,
        'API_BACKEND_REDIRECTED',
        `The API backend at ${origin} answered HTTP ${upstream.status} with a redirect instead of an API response.`,
        'BACKEND_ORIGIN must point directly to the Adventure Forge Express backend, not to a login page, preview proxy or development URL.',
      );
    }
    return upstream;
  }

  const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
  if (!options.allowRedirect && contentType.includes('text/html')) {
    return jsonError(
      502,
      'API_BACKEND_HTML',
      `The API backend at ${origin} answered HTTP ${upstream.status} with an HTML page instead of JSON.`,
      'BACKEND_ORIGIN must point to the Adventure Forge Express backend that serves /api/* and holds the Google Cloud credentials.',
    );
  }

  return upstream;
}
