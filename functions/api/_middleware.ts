/**
 * Cloudflare Pages API bridge for Adventure Forge.
 *
 * The Vite storefront uses same-origin /api/* requests. This Pages Function
 * forwards those requests to the existing Express backend while keeping the
 * browser-facing origin on the Cloudflare domain. That preserves HttpOnly
 * cookies and gives WebAuthn the storefront's real hostname.
 *
 * Keep this route limited to /api so static storefront assets are served
 * directly by Cloudflare Pages.
 */
const BACKEND_ORIGIN =
  'https://ais-dev-je7lb6f3ztrqz2lnanzzpf-557421888485.us-west1.run.app';

interface PagesApiContext {
  request: Request;
}

export async function onRequest({request}: PagesApiContext): Promise<Response> {
  const incomingUrl = new URL(request.url);
  const upstreamUrl = new URL(
    `${incomingUrl.pathname}${incomingUrl.search}`,
    BACKEND_ORIGIN,
  );

  const headers = new Headers(request.headers);
  // The Express backend uses these forwarded values for secure cookies,
  // CSRF origin checks, and WebAuthn RP ID/origin validation.
  headers.set('x-forwarded-host', incomingUrl.host);
  headers.set('x-forwarded-proto', incomingUrl.protocol.slice(0, -1));
  headers.delete('host');

  const method = request.method.toUpperCase();
  const init: RequestInit = {
    method,
    headers,
    redirect: 'manual',
    cache: 'no-store',
  };

  if (method !== 'GET' && method !== 'HEAD') {
    init.body = request.body;
  }

  // Return the upstream response directly so Set-Cookie, status codes,
  // streaming ZIP downloads, and error payloads pass through unchanged.
  return fetch(new Request(upstreamUrl.toString(), init));
}
