import { bounded, decode, https, parseRetryAfter, UpstreamError } from "./http";
import { check, field, list, object } from "./normalize";
import type { Fields, HttpTransport, McpTransport } from "./ports";

const VERSION = "2025-06-18";
export function mcpHttp(endpoint: string, token: string, http: HttpTransport = fetch): McpTransport {
  https(endpoint);
  let session = "",
    version = VERSION;
  async function send(message?: Fields, signal?: AbortSignal) {
    const headers = new Headers({
      Authorization: "Bearer " + token,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    });
    if (session) headers.set("Mcp-Session-Id", session);
    if (message?.method !== "initialize") headers.set("MCP-Protocol-Version", version);
    const result = await http(endpoint, {
      headers,
      method: message ? "POST" : "DELETE",
      redirect: "manual",
      body: message && JSON.stringify(message),
      signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]),
    });
    if (!result.ok) {
      await result.body?.cancel().catch(() => undefined);
      throw new UpstreamError(result.status, {
        retryAfter: parseRetryAfter(result.headers.get("Retry-After")),
        wwwAuthenticate: result.headers.get("WWW-Authenticate") ?? undefined,
      });
    }
    const nextSession = result.headers.get("Mcp-Session-Id");
    if (nextSession) session = nextSession;
    return result;
  }
  return {
    async request(message, signal) {
      const r = await send(message, signal);
      const data: unknown = r.headers.get("Content-Type")?.includes("text/event-stream")
        ? await sse(r.body, message.id)
        : JSON.parse(decode(await bounded(r.body)));
      if (message.method === "initialize") version = field(object(object(data).result).protocolVersion);
      return data;
    },
    async notify(message, signal) {
      await (await send(message, signal)).body?.cancel();
    },
    async close() {
      if (session)
        await send()
          .then((r) => r.body?.cancel())
          .catch(() => undefined);
    },
  };
}
function parseSseEvent(event: string, id: unknown) {
  const json = event
    .split(/\r?\n/)
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5))
    .join("\n")
    .trim();
  if (!json || json === "[DONE]") return null;
  const v = object(JSON.parse(json));
  if (v.id === undefined && typeof v.method === "string") return null;
  check(v.id === id && !v.method, "Unexpected MCP response.");
  return v;
}
async function sse(body: ReadableStream<Uint8Array> | null, id: unknown) {
  check(body);
  const reader = body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "",
    size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        pending += decoder.decode();
        const final = parseSseEvent(pending, id);
        check(final, "Missing MCP response.");
        return final;
      }
      check((size += value.length) <= 4194304, "Missing MCP response.");
      pending += decoder.decode(value, { stream: true });
      const events = pending.split(/\r?\n\r?\n/);
      pending = events.pop()!;
      for (const event of events) {
        const parsed = parseSseEvent(event, id);
        if (parsed) return parsed;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export function mcp(port: McpTransport, allowed: string[], { requireReadOnly = false } = {}) {
  let nextId = 0,
    ready: Promise<void> | undefined;
  const tools = new Map<string, Fields>();
  async function rpc(method: string, params: Fields, signal?: AbortSignal) {
    const id = ++nextId,
      response = object(await port.request({ jsonrpc: "2.0", id, method, params }, signal));
    check(
      response.jsonrpc === "2.0" && response.id === id && !response.error && !response.method,
      "MCP request failed.",
    );
    return object(response.result);
  }
  async function discover(signal?: AbortSignal) {
    const init = await rpc(
      "initialize",
      { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: "openmimi", version: "1" } },
      signal,
    );
    check(
      [VERSION, "2025-03-26", "2025-11-25", "2024-11-05"].includes(field(init.protocolVersion)),
      "Unsupported MCP version.",
    );
    await port.notify({ jsonrpc: "2.0", method: "notifications/initialized" }, signal);
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const page = await rpc("tools/list", cursor ? { cursor } : {}, signal);
      for (const entry of list(page.tools).map(object)) {
        const name = field(entry.name);
        if (!allowed.includes(name)) continue;
        const hints = object(entry.annotations ?? {});
        check(
          hints.destructiveHint !== true &&
            (requireReadOnly ? hints.readOnlyHint === true : hints.readOnlyHint !== false) &&
            !tools.has(name),
          "Unsafe or ambiguous MCP tool.",
        );
        tools.set(name, object(entry.inputSchema ?? {}));
      }
      if (!page.nextCursor) return;
      cursor = field(page.nextCursor, 2048);
    }
    throw new Error("Too many MCP tool pages.");
  }
  async function has(name: string, signal?: AbortSignal) {
    await (ready ??= discover(signal));
    return tools.has(name);
  }
  async function call(name: string, args: Fields, signal?: AbortSignal): Promise<unknown> {
    check(await has(name, signal), "Required read tool unavailable.");
    const schema = tools.get(name)!;
    check(
      list(schema.required ?? []).every((k) => typeof k === "string" && Object.hasOwn(args, k)),
      "Missing tool argument.",
    );
    if (schema.properties)
      for (const k of Object.keys(args)) {
        if (!Object.hasOwn(object(schema.properties), k)) {
          check(
            ["cursor", "page", "page_size", "limit", "offset"].includes(k) &&
              !args.cursor &&
              !args.offset &&
              !(Number(args.page) > 1),
            "Unsupported tool argument.",
          );
          delete args[k];
        }
      }
    const result = await rpc("tools/call", { name, arguments: args }, signal);
    check(!result.isError, "Recorder tool failed.");
    if (result.structuredContent != null) return result.structuredContent;
    const content = list(result.content).map(object);
    check(
      content.length && content.every((v) => v.type === "text" && typeof v.text === "string"),
      "Unknown tool response.",
    );
    const text = content.map((c) => c.text).join("\n");
    if (/^\s*[\[{]/.test(text)) {
      try {
        return JSON.parse(text);
      } catch {
        /* Plain notes can start with a timestamp or checklist. */
      }
    }
    return text;
  }
  return { call, has, close: () => port.close() };
}
