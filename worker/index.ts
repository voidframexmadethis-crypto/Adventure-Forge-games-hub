// Cloudflare Worker entry for the Adventure Forge storefront.
// The site is static. There is no API backend and no Google Cloud Run service.
// Cloudflare serves the built dist/ folder, including /catalog.json and /uploads/*.
interface StaticAssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: StaticAssetsBinding;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (!env || !env.ASSETS) {
      return new Response('Static assets are not bound.', {status: 500});
    }
    return env.ASSETS.fetch(request);
  },
};
