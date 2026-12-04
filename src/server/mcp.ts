/**
 * A small MCP (Model Context Protocol) client for the server handler: connect to
 * remote MCP servers over Streamable HTTP and use their tools like your own.
 * Only what a chat needs: initialize, tools/list and tools/call.
 */
import type { ChatTool, ToolContext } from './index';

export type McpServerConfig = {
  /** The server's Streamable HTTP endpoint, e.g. 'https://mcp.example.com/mcp'. */
  url: string;
  /** Sent with every request, e.g. `{ Authorization: 'Bearer …' }`. A function is called per request. */
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /** Put `prefix_` in front of this server's tool names (to avoid clashes between servers). */
  prefix?: string;
  /** Only offer these tools (names as the server lists them). Default: all. */
  tools?: string[];
  /**
   * Which tools ask the user first. Default: every tool the server doesn't mark read-only
   * (`annotations.readOnlyHint`). `true` / `false` for all, a list of names, or a function.
   */
  needsApproval?: boolean | string[] | ((tool: string, args: unknown) => boolean);
  /** How long the tool list is cached. Default 5 minutes. */
  cacheMs?: number;
  /** Per-request timeout. Default 30 seconds. */
  timeoutMs?: number;
};

type Json = Record<string, any>;
type McpTool = { name: string; description?: string; inputSchema?: Json; annotations?: { readOnlyHint?: boolean; title?: string } };
type Session = { id?: string; version: string };

const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'react-native-ai-chat-kit', version: '0.6.0' };

const sessions = new Map<string, Session>();
const toolCache = new Map<string, { at: number; tools: McpTool[] }>();
let nextId = 1;

export class McpError extends Error {}

async function resolveHeaders(config: McpServerConfig): Promise<Record<string, string>> {
  return typeof config.headers === 'function' ? await config.headers() : config.headers ?? {};
}

/** Read JSON-RPC messages from a JSON or text/event-stream response and return the one answering `id`. */
async function readReply(res: Response, id: number): Promise<Json> {
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (value) buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = done ? '' : blocks.pop() ?? '';
        for (const block of done ? blocks.concat(buffer ? [buffer] : []) : blocks) {
          const data = block
            .split(/\r?\n/)
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trimStart())
            .join('\n');
          if (!data) continue;
          try {
            const msg = JSON.parse(data);
            if (msg && msg.id === id) return msg;
          } catch {
            /* not JSON */
          }
        }
        if (done) break;
      }
    } finally {
      reader.cancel().catch(() => {});
    }
    throw new McpError('MCP server closed the stream without a reply');
  }
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new McpError(`MCP server sent an unreadable reply (${res.status})`);
  }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const msg = list.find((m: Json) => m && m.id === id);
  if (!msg) throw new McpError('MCP server reply had no matching id');
  return msg;
}

async function post(config: McpServerConfig, doFetch: typeof fetch, body: Json, session?: Session, signal?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 30_000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await doFetch(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(session ? { 'MCP-Protocol-Version': session.version } : {}),
        ...(session?.id ? { 'Mcp-Session-Id': session.id } : {}),
        ...(await resolveHeaders(config)),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function initialize(config: McpServerConfig, doFetch: typeof fetch): Promise<Session> {
  const id = nextId++;
  const res = await post(config, doFetch, {
    jsonrpc: '2.0',
    id,
    method: 'initialize',
    params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
  });
  if (!res.ok) throw new McpError(`MCP server ${config.url} returned ${res.status} on initialize`);
  const reply = await readReply(res, id);
  if (reply.error) throw new McpError(`MCP initialize failed: ${reply.error.message ?? 'unknown error'}`);
  const session: Session = { id: res.headers.get('mcp-session-id') ?? undefined, version: reply.result?.protocolVersion ?? PROTOCOL_VERSION };
  const note = await post(config, doFetch, { jsonrpc: '2.0', method: 'notifications/initialized' }, session);
  await note.body?.cancel().catch(() => {});
  sessions.set(config.url, session);
  return session;
}

/** One JSON-RPC call, starting (or restarting an expired) session as needed. */
async function call(config: McpServerConfig, doFetch: typeof fetch, method: string, params: Json, signal?: AbortSignal): Promise<Json> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const session = sessions.get(config.url) ?? (await initialize(config, doFetch));
    const id = nextId++;
    const res = await post(config, doFetch, { jsonrpc: '2.0', id, method, params }, session, signal);
    if (res.status === 404 && session.id && attempt === 0) {
      sessions.delete(config.url); // the server forgot the session: start a new one
      continue;
    }
    if (!res.ok) throw new McpError(`MCP server ${config.url} returned ${res.status} on ${method}`);
    const reply = await readReply(res, id);
    if (reply.error) throw new McpError(reply.error.message ?? `MCP ${method} failed`);
    return reply.result ?? {};
  }
  throw new McpError(`MCP ${method} failed`);
}

async function listTools(config: McpServerConfig, doFetch: typeof fetch): Promise<McpTool[]> {
  const cached = toolCache.get(config.url);
  if (cached && Date.now() - cached.at < (config.cacheMs ?? 5 * 60_000)) return cached.tools;
  const tools: McpTool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await call(config, doFetch, 'tools/list', cursor ? { cursor } : {});
    tools.push(...(Array.isArray(result.tools) ? result.tools : []));
    cursor = typeof result.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined;
    if (!cursor) break;
  }
  toolCache.set(config.url, { at: Date.now(), tools });
  return tools;
}

/** Text an MCP tool result carries, for the model. */
function resultText(result: Json): string {
  const parts: string[] = [];
  for (const item of Array.isArray(result.content) ? result.content : []) {
    if (item?.type === 'text' && typeof item.text === 'string') parts.push(item.text);
    else if (item?.type === 'resource' && typeof item.resource?.text === 'string') parts.push(item.resource.text);
    else if (item?.type === 'resource_link' && item.uri) parts.push(`${item.name ?? 'Link'}: ${item.uri}`);
    else if (item?.type) parts.push(`[${item.type}]`);
  }
  return parts.join('\n');
}

/** Provider tool names: letters, digits, _ and - only, at most 64 characters. */
const safeName = (name: string) => name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);

function approvalFor(config: McpServerConfig, tool: McpTool): ChatTool['needsApproval'] {
  const rule = config.needsApproval;
  if (typeof rule === 'boolean') return rule;
  if (Array.isArray(rule)) return rule.includes(tool.name);
  if (typeof rule === 'function') return (args: unknown) => rule(tool.name, args);
  return tool.annotations?.readOnlyHint !== true;
}

/** The tools of one or more MCP servers, as ChatTools. Servers that can't be reached are skipped (and logged). */
export async function loadMcpTools(servers: McpServerConfig[], doFetch: typeof fetch = fetch): Promise<Record<string, ChatTool>> {
  const out: Record<string, ChatTool> = {};
  await Promise.all(
    servers.map(async (config) => {
      let tools: McpTool[];
      try {
        tools = await listTools(config, doFetch);
      } catch (e) {
        console.error(`[react-native-ai-chat-kit/server] MCP server ${config.url} unavailable:`, e instanceof Error ? e.message : e);
        return;
      }
      for (const tool of tools) {
        if (!tool?.name || (config.tools && !config.tools.includes(tool.name))) continue;
        const name = safeName(config.prefix ? `${config.prefix}_${tool.name}` : tool.name);
        out[name] = {
          description: tool.description ?? tool.annotations?.title ?? tool.name,
          parameters: tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : { type: 'object', properties: {} },
          needsApproval: approvalFor(config, tool),
          label: tool.annotations?.title ? `${tool.annotations.title}…` : undefined,
          async execute(args: unknown, context: ToolContext) {
            const result = await call(config, doFetch, 'tools/call', { name: tool.name, arguments: args ?? {} }, context.signal);
            const text = resultText(result);
            if (result.isError) throw new McpError(text || `${tool.name} failed`);
            return result.structuredContent ?? text;
          },
        };
      }
    }),
  );
  return out;
}

/** For tests: forget cached sessions and tool lists. */
export function resetMcpCache(): void {
  sessions.clear();
  toolCache.clear();
}
