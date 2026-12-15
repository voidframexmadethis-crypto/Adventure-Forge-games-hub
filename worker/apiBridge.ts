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
  [key: string]: unknown;
}

// The deployment may already hold the backend URL under an older name. Read every
// supported name so the site connects without a new manual setting when one exists.
export const BACKEND_ENV_KEYS = [
  'BACKEND_ORIGIN',
  'BACKEND_URL',
  'API_ORIGIN',
  'API_URL',
  'EXPRESS_ORIGIN',
  'SERVER_URL',
  'APP_URL',
  'CLOUD_RUN_URL',
] as const;

function envString(env: ApiBridgeEnv | undefined, key: string): string {
  const value = env?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

export function describeBackendConfig(env: ApiBridgeEnv | undefined): {
  configured: boolean;
  variablesSet: string[];
} {
  const variablesSet = BACKEND_ENV_KEYS.filter((key) => Boolean(envString(env, key)));
  return {configured: variablesSet.length > 0, variablesSet};
}

export interface ProxyOptions {
  /** /uploads redirects to a signed Cloud Storage URL, so external redirects are allowed there. */
  allowRedirect?: boolean;
}

export function resolveBackendOrigin(env: ApiBridgeEnv | undefined): string | null {
  for (const key of BACKEND_ENV_KEYS) {
    const raw = envString(env, key);
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      return parsed.origin;
    } catch {
      // Ignore a malformed value and try the next supported name.
    }
  }
  return null;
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
    const config = describeBackendConfig(env);
    return jsonError(
      502,
      'API_BACKEND_NOT_CONFIGURED',
      `The Adventure Forge API backend is not connected to this site: no backend URL is set on the Cloudflare deployment (checked ${BACKEND_ENV_KEYS.join(', ')}; set: ${config.variablesSet.length > 0 ? config.variablesSet.join(', ') : 'none'}).`,
      'Set BACKEND_ORIGIN to the public base URL of the existing Express backend in the Cloudflare Worker settings, then redeploy. Open /api/backend-status for a full diagnostic.',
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

// Public diagnostic: says which backend URL is configured and what it answers.
// It never returns a secret, only the public host and the probe result.
export async function backendStatusResponse(
  env: ApiBridgeEnv | undefined,
): Promise<Response> {
  const config = describeBackendConfig(env);
  const origin = resolveBackendOrigin(env);
  if (!origin) {
    return new Response(
      JSON.stringify({
        ok: false,
        code: 'API_BACKEND_NOT_CONFIGURED',
        configured: false,
        variablesSet: config.variablesSet,
        checkedVariables: BACKEND_ENV_KEYS,
        error:
          'No backend URL is set on this Cloudflare deployment. The storefront is static only, so /api/* cannot reach the Express backend.',
        hint:
          'Set BACKEND_ORIGIN (or BACKEND_URL / API_URL) to the public base URL of the existing Express backend, then redeploy.',
      }),
      {status: 502, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}},
    );
  }

  let probeStatus = 0;
  let probeType = '';
  let redirectHost = '';
  let healthy = false;
  let probeError = '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const probe = await fetch(`${origin}/api/health`, {
      method: 'GET',
      redirect: 'manual',
      headers: {Accept: 'application/json'},
      signal: controller.signal,
    });
    clearTimeout(timer);
    probeStatus = probe.status;
    probeType = (probe.headers.get('content-type') || '').toLowerCase();
    if (probe.status >= 300 && probe.status < 400) {
      const location = probe.headers.get('location') || '';
      try {
        redirectHost = new URL(location, `${origin}/api/health`).host;
      } catch {
        redirectHost = '';
      }
    }
    healthy = probe.status === 200 && probeType.includes('application/json');
  } catch (err) {
    probeError = err instanceof Error ? err.message : 'network error';
  }

  const loginWall = Boolean(redirectHost && redirectHost !== new URL(origin).host);
  return new Response(
    JSON.stringify({
      ok: healthy,
      configured: true,
      variablesSet: config.variablesSet,
      backendHost: new URL(origin).host,
      probe: {
        path: '/api/health',
        status: probeStatus,
        contentType: probeType,
        redirectHost,
        error: probeError,
      },
      error: healthy
        ? null
        : loginWall
          ? `The configured backend redirects to ${redirectHost}, which is a sign-in page, not the Express API.`
          : probeError
            ? `The configured backend could not be reached: ${probeError}`
            : `The configured backend answered HTTP ${probeStatus}${probeType ? ` (${probeType})` : ''} instead of the Express health JSON.`,
      hint: healthy
        ? null
        : loginWall
          ? 'Use a publicly reachable Express backend URL. An AI Studio preview URL needs a Google sign-in and cannot serve the storefront.'
          : 'Check that the Express backend is running, public, and serves /api/health.',
    }),
    {
      status: healthy ? 200 : 502,
      headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'},
    },
  );
}
