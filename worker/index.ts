// Cloudflare Worker entry for the Adventure Forge storefront.
//
// Static files come from the ASSETS binding (the built dist/ folder). API and
// public media requests go to the Express backend through the shared bridge.
// Without this route the Worker answers /api/* with the SPA HTML (GET) or 405
// (POST), which is what "cloud upload session could not be created" reported.
import {backendStatusResponse, proxyApiRequest, type ApiBridgeEnv} from './apiBridge';

interface StaticAssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv extends ApiBridgeEnv {
  ASSETS: StaticAssetsBinding;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (!env || !env.ASSETS) {
      return new Response(
        JSON.stringify({
          code: 'ASSETS_BINDING_MISSING',
          error:
            'The Worker has no ASSETS binding. Bind the built dist/ folder as static assets named ASSETS.',
        }),
        {status: 500, headers: {'Content-Type': 'application/json; charset=utf-8'}},
      );
    }
    const url = new URL(request.url);
    if (url.pathname === '/api/backend-status') {
      return backendStatusResponse(env);
    }
    if (url.pathname.startsWith('/api/') || url.pathname === '/api') {
      return proxyApiRequest(request, env);
    }
    if (url.pathname.startsWith('/uploads/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(
          JSON.stringify({code: 'METHOD_NOT_ALLOWED', error: 'Media files are read-only.'}),
          {status: 405, headers: {'Content-Type': 'application/json; charset=utf-8'}},
        );
      }
      return proxyApiRequest(request, env, {allowRedirect: true});
    }
    return env.ASSETS.fetch(request);
  },
};
