import { proxyAdmin } from '../../src/lib/proxy';
export function onRequest(context: { request: Request }): Promise<Response> {
  return proxyAdmin(context.request);
}
