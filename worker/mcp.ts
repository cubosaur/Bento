/* The door for agents, in the language they speak: MCP (Model Context Protocol, over HTTP, one
 * question and one answer in JSON). What an agent can do with Bento is in agents.ts; this file only
 * talks. Written by hand, without a library: the engine of the Windows app has no Node, and it is
 * little.
 *
 * Two generations of agents ask:
 *  - from 2026-07-28 on each question says itself which version it speaks (`_meta`), and the headers
 *    of the request repeat it;
 *  - before, a talk began with `initialize`. Nothing is remembered of it here: Bento gives no
 *    session, which that version allows.
 *
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http */

export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

export interface Tool {
  name: string;
  title: string;
  description: string;
  /** JSON Schema of what it takes. */
  input: { type: 'object'; properties: Record<string, object>; required?: string[]; additionalProperties: false };
  /** Changes nothing. */
  reads: boolean;
  /** Takes something away: the person is asked each time, whatever they allowed before. */
  deletes?: boolean;
  run(args: Record<string, unknown>): Promise<Content[]>;
}

/** Something the agent can put right itself: it is told in words what to do instead. */
export class ToolError extends Error {}

export interface Talk {
  version: string;
  /** For the agent, before it does anything. (Claude Code reads 4096 characters.) */
  instructions: string;
  tools: Tool[];
}

const MODERN = '2026-07-28';
/** The newest first. */
const BEFORE = ['2025-11-25', '2025-06-18', '2025-03-26'];
const META = 'io.modelcontextprotocol/';
const MAX_ASK = 4 * 1024 * 1024;

const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const nothing = (status: number, more: Record<string, string> = {}) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...more } });

/** `=?base64?…?=`: how a header carries a name with other letters in it. */
function plain(value: string | null): string | null {
  const packed = value?.match(/^=\?base64\?([A-Za-z0-9+/=]*)\?=$/);
  if (!packed) return value;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(packed[1]), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** `talk` is given the name the agent calls itself, when it says one. */
export async function handleMcp(request: Request, talk: (agent: string) => Promise<Talk>): Promise<Response> {
    // A page of another site, open in the browser of the person, must not talk to this one.
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== new URL(request.url).origin) return nothing(403);
  if (request.method !== 'POST') return nothing(405, { Allow: 'POST' });

  let id: string | number | null = null;
  const fail = (status: number, code: number, message: string, data?: object) => new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } }), { status, headers: HEADERS });

  const text = await request.text();
  if (text.length > MAX_ASK) return fail(413, -32600, 'the question is too large');
  let ask: Record<string, unknown>;
  try {
    ask = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return fail(400, -32700, 'not JSON');
  }
  if (!ask || typeof ask !== 'object' || Array.isArray(ask) || ask.jsonrpc !== '2.0' || typeof ask.method !== 'string') return fail(400, -32600, 'not one JSON-RPC request');
  // A notification wants no answer, and Bento has nothing to do for one.
  if (ask.id === undefined) return nothing(202);
  if (typeof ask.id !== 'string' && typeof ask.id !== 'number') return fail(400, -32600, 'the id must be a string or a number');
  id = ask.id;

  const method = ask.method;
  const params = (ask.params && typeof ask.params === 'object' ? ask.params : {}) as Record<string, unknown>;
  const meta = (params._meta && typeof params._meta === 'object' ? params._meta : {}) as Record<string, unknown>;
  const says = request.headers.get('MCP-Protocol-Version');
  const speaks = meta[`${META}protocolVersion`];
  const modern = speaks !== undefined || (says !== null && !BEFORE.includes(says));

  if (modern) {
    const asked = String(speaks ?? says);
    if (asked !== MODERN) return fail(400, -32022, 'Unsupported protocol version', { supported: [MODERN, ...BEFORE], requested: asked });
    const wrong =
      says !== speaks ? 'MCP-Protocol-Version'
      : request.headers.get('Mcp-Method') !== method ? 'Mcp-Method'
      : method === 'tools/call' && plain(request.headers.get('Mcp-Name')) !== params.name ? 'Mcp-Name'
      : null;
    if (wrong) return fail(400, -32020, `Header mismatch: ${wrong} is missing or is not what the body says`);
  }

  const { version, instructions, tools } = await talk(String((meta[`${META}clientInfo`] as { name?: unknown } | undefined)?.name ?? '').slice(0, 60));
  const me = { name: 'bento', title: 'Bento', version };
  /** What an answer of today has more than one of before. `keep`: how long it may be kept (ms). */
  const give = (result: object, keep?: number) =>
    new Response(JSON.stringify({ jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result, ...(keep === undefined ? {} : { ttlMs: keep, cacheScope: 'private' }), _meta: { [`${META}serverInfo`]: me } } : result }), { status: 200, headers: HEADERS });

  if (method === 'server/discover' && modern) return give({ supportedVersions: [MODERN, ...BEFORE], capabilities: { tools: {} }, instructions }, 60_000);
  if (method === 'initialize' && !modern) {
    const asked = String(params.protocolVersion);
    return give({ protocolVersion: BEFORE.includes(asked) ? asked : BEFORE[0], capabilities: { tools: {} }, serverInfo: me, instructions });
  }
  if (method === 'ping' && !modern) return give({});
  if (method === 'tools/list') {
    return give({ tools: tools.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.input, annotations: { title: t.title, readOnlyHint: t.reads, ...(t.reads ? {} : { destructiveHint: !!t.deletes }), openWorldHint: false }, ...(t.deletes ? { _meta: { 'anthropic/requiresUserInteraction': true } } : {}) })) }, 60_000);
  }
  if (method === 'tools/call') {
    const tool = tools.find((t) => t.name === params.name);
    if (!tool) return fail(modern ? 400 : 200, -32602, `Unknown tool: ${String(params.name).slice(0, 100)}`);
    const args = (params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {}) as Record<string, unknown>;
    try {
      const other = Object.keys(args).find((k) => !(k in tool.input.properties));
      if (other) throw new ToolError(`There is no "${other.slice(0, 100)}" here. ${tool.name} takes: ${Object.keys(tool.input.properties).join(', ')}.`);
      const missing = tool.input.required?.find((k) => args[k] === undefined);
      if (missing) throw new ToolError(`${tool.name} needs "${missing}".`);
      return give({ content: await tool.run(args), isError: false });
    } catch (err) {
      if (!(err instanceof ToolError)) throw err;
      return give({ content: [{ type: 'text', text: err.message }], isError: true });
    }
  }
  return fail(modern ? 404 : 200, -32601, `Method not found: ${method.slice(0, 100)}`);
}
