import { proxyCatalog } from '../../src/lib/proxy';

export function onRequest(context: { request: Request }): Promise<Response> {
  return proxyCatalog(context.request);
}
