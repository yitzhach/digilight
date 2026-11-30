// routes.ts — the Worker's routes (docs/phase-8.md section 3): GET / (name and version), POST
// /v1/render (a photo and a document to a PNG), POST /mcp (remote MCP). All but GET / need the key.

import { refuse, type Env } from './auth.ts';
import { mcp } from './mcp.ts';
import { render } from './v1.ts';
import { VERSION } from './version.ts';

export const error = (status: number, code: string, message: string): Response =>
  new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json' } });

export async function handle(req: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (pathname === '/' && req.method === 'GET') return Response.json({ name: 'DigiLight API', version: VERSION, endpoints: ['POST /v1/render', 'POST /mcp'] });
  if (pathname !== '/v1/render' && pathname !== '/mcp') return error(404, 'not_found', 'The endpoints are POST /v1/render and POST /mcp.');
  const no = await refuse(req, env);
  if (no) return error(no.status, no.code, no.message);
  try {
    return pathname === '/mcp' ? await mcp(req) : await render(req);
  } catch (e) {
    return error(500, 'internal', e instanceof Error ? e.message : String(e));
  }
}
