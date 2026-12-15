/**
 * Cloudflare Pages API bridge for Adventure Forge.
 *
 * The Vite storefront uses same-origin /api/* requests. This Pages Function
 * forwards those requests to the Express backend set in BACKEND_ORIGIN while
 * keeping the browser-facing origin on the Cloudflare domain. That preserves
 * HttpOnly cookies and gives WebAuthn the storefront's real hostname.
 *
 * Keep this route limited to /api so static storefront assets are served
 * directly by Cloudflare Pages. Uploads are forwarded by functions/uploads.
 */
import {proxyApiRequest, type ApiBridgeEnv} from '../../worker/apiBridge';

interface PagesApiContext {
  request: Request;
  env?: ApiBridgeEnv;
}

export async function onRequest({request, env}: PagesApiContext): Promise<Response> {
  return proxyApiRequest(request, env);
}
