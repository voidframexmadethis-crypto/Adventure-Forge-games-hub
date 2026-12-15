/**
 * Forwards public storefront media (/uploads/*) to the Express backend, which
 * serves local media or redirects to a short-lived Google Cloud Storage URL.
 */
import {proxyApiRequest, type ApiBridgeEnv} from '../../worker/apiBridge';

interface PagesUploadsContext {
  request: Request;
  env?: ApiBridgeEnv;
}

export async function onRequest({request, env}: PagesUploadsContext): Promise<Response> {
  return proxyApiRequest(request, env, {allowRedirect: true});
}
