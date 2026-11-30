// mcp.ts — the remote MCP server (docs/phase-8.md section 3): Streamable HTTP, stateless, a JSON
// reply to each POST (no streaming, no session id). The same hand-written JSON-RPC as Phase 7's
// server (D-080): initialize, ping, tools/list, tools/call; notifications are taken with 202.

import { VERSION } from './version.ts';
import { callTool, INSTRUCTIONS, TOOLS } from './tools.ts';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
type Id = string | number | null;
interface Message { jsonrpc?: string; id?: Id; method?: string; params?: Record<string, unknown> }

async function answer(m: unknown): Promise<object | null> {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
  const msg = m as Message;
  if (msg.id === undefined) return null; // a notification (initialized, cancelled): nothing to answer
  const ok = (result: object) => ({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion as string | undefined;
      return ok({ protocolVersion: asked && VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'digilight', title: 'DigiLight (hosted)', version: VERSION }, instructions: INSTRUCTIONS });
    }
    case 'ping': return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: false, idempotentHint: true, openWorldHint: false } })) });
    case 'tools/call': return ok(await callTool(msg.params?.name, (msg.params?.arguments as Record<string, unknown> | undefined) ?? {}));
    default: return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${String(msg.method)}` } };
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** POST /mcp: one message or a batch. */
export async function mcp(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('This MCP server answers POST only (no event stream).', { status: 405, headers: { allow: 'POST' } });
  let body: unknown;
  try { body = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(answer))).filter((r) => r !== null);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const r = await answer(body);
  return r ? json(r) : new Response(null, { status: 202 });
}
