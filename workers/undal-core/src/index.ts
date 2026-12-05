import { handleRequest } from './http';
import type { Env } from './contracts';

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
