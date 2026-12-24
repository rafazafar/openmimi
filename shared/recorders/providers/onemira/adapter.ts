import { descriptor } from "../../catalog";
import { pathId } from "../../http";
import { mcp } from "../../mcp";
import {
  bytes,
  check,
  field,
  JSON_LIMIT,
  list,
  minutes,
  object,
  recording,
  transcript,
} from "../../normalize";
import type { McpTransport } from "../../ports";
import type { NormalizedRecording, RecorderAdapter, Selection } from "../../types";

export const onemiraTools = ["mira_sessions", "mira_session_read", "mira_segments"];
type MarkdownReader = (body: string, id: string) => NormalizedRecording;
function fromVault(body: string, id: string, selection: Selection, parse?: MarkdownReader) {
  check(
    parse && body.trimStart().startsWith("---"),
    "Select an OKF file or use a structured session server.",
  );
  const record = parse(body, id);
  check(record.externalId === id);
  if (selection.transcript === false) {
    record.segments = [];
    record.speakers = {};
  }
  if (selection.summary === false) record.summary = null;
  return record.summary || record.segments.length ? record : null;
}

export function oneMira(port: McpTransport, parse?: MarkdownReader): RecorderAdapter {
  const client = mcp(port, onemiraTools);
  return {
    descriptor: descriptor("onemira-mcp"),
    close: client.close,
    async list(q, signal) {
      const row = object(
        await client.call("mira_sessions", { action: "list", limit: Math.min(q.limit ?? 20, 50) }, signal),
      );
      return {
        items: list(row.sessions).map((x) => ({
          kind: "sessions",
          externalId:
            typeof x === "string"
              ? field(x.replace(/^sessions\//, "").replace(/\.md$/, ""))
              : field(object(x).session_id ?? object(x).id),
        })),
      };
    },
    async read(ref, selection = {}, signal) {
      pathId(ref.externalId);
      const args = { session_id: ref.externalId };
      const v = object(
        await ((await client.has("mira_session_read", signal))
          ? client.call("mira_session_read", args, signal)
          : client.call("mira_sessions", { ...args, action: "show" }, signal)),
      );
      // The standalone MCP server can fall back to a vault index and raw Markdown.
      if (parse && v.action === "show" && Array.isArray(v.sessions)) {
        const body = await client.call("mira_segments", args, signal);
        check(typeof body === "string");
        return fromVault(body, ref.externalId, selection, parse);
      }
      check((v.session_id ?? v.id) === ref.externalId);
      if (v.active || v.status === "active") return null;
      const title = field(v.title ?? "OneMira session", 200),
        segments = [];
      if (selection.transcript !== false) {
        let cursor: string | undefined,
          pages = 0,
          size = 0;
        do {
          check(++pages <= 100, "Too many segment pages.");
          const result = await client.call(
            "mira_segments",
            { ...args, ...(cursor ? { cursor } : {}) },
            signal,
          );
          if (typeof result === "string") return fromVault(result, ref.externalId, selection, parse);
          const data = Array.isArray(result) ? { segments: result } : object(result);
          const batch = transcript(list(data.segments));
          check(
            segments.length + batch.length <= 20000 &&
              (size += bytes(batch)) <= JSON_LIMIT &&
              (!data.nextCursor || (batch.length && cursor !== data.nextCursor)),
          );
          segments.push(...batch);
          cursor = data.nextCursor ? field(data.nextCursor) : undefined;
        } while (cursor);
      }
      const summary =
        selection.summary === false ? null : minutes(title, v.summary, v.decisions, v.action_items);
      return !segments.length && !summary
        ? null
        : recording("onemira", "sessions", ref.externalId, title, v.started_at ?? v.created_at, {
            segments,
            summary,
            language: v.language,
          });
    },
  };
}
