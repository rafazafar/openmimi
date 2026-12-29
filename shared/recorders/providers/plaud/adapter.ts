import { descriptor } from "../../catalog";
import { https, page, pathId, rest } from "../../http";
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
import type { Fields, HttpTransport, McpTransport } from "../../ports";
import type { NormalizedAudio, RecorderAdapter } from "../../types";

export const plaudTools = ["list_files", "get_file", "get_transcript", "get_note"];
export const plaudOAuthTools = ["get_current_user", ...plaudTools];
export const PLAUD_MCP = "https://mcp.plaud.ai/mcp";
export const PLAUD_API_BASE = "https://platform.plaud.ai/developer/api";
export const plaudEmbedded: RecorderAdapter = { descriptor: descriptor("plaud-embedded") };

/** The host runs plaud audio <id> or an authorized Developer API resolver. */
export async function plaudAudio(
  id: string,
  resolve: (id: string) => Promise<unknown>,
  now = Date.now,
): Promise<NormalizedAudio> {
  pathId(id);
  check(/^[\w][\w.-]*$/.test(id));
  const row = await resolve(id);
  const url =
    typeof row === "string"
      ? row
      : field(object(row).presigned_url ?? object(row).url ?? object(row).download_url, 8192);
  return {
    kind: "url",
    url: https(url),
    expiresAt: now() + 86400000,
    refresh: () => plaudAudio(id, resolve, now),
  };
}

/** Portal protocol used by @plaud-ai/cli 0.3.21. This needs a separate Developer API bearer. */
export function plaudDeveloperAudio(
  token: string,
  id: string,
  http: HttpTransport = fetch,
  signal?: AbortSignal,
) {
  const get = rest(PLAUD_API_BASE, token, http);
  return plaudAudio(id, async (key) => {
    const file = object(await get("/open/third-party/files/" + pathId(key), {}, signal));
    check(file.id === key);
    return file;
  });
}

export function plaudNoteText(note: unknown) {
  if (typeof note === "string") return note;
  const v = Array.isArray(note) ? { notes: note } : object(note);
  if (!v.notes) return v.markdown ?? v.note ?? v.summary;
  const notes = list(v.notes).map(object);
  return (notes.find((n) => n.data_type === "auto_sum_note") ?? notes[0])?.data_content;
}
export const plaudSeconds = (value: unknown) => (typeof value === "number" ? value / 1000 : value);
export function plaudLines(input: unknown) {
  if (!Array.isArray(input)) return transcript(input);
  return transcript(
    input.map(object).map((r) => ({
      ...r,
      start: r.start ?? plaudSeconds(r.start_time),
      end: r.end ?? plaudSeconds(r.end_time ?? r.start_time),
      speakerName: r.speaker_name ?? r.speakerName ?? (typeof r.speaker === "string" ? r.speaker : undefined),
    })),
  );
}
export async function readPlaudTranscript(call: (name: string, extra?: Fields) => Promise<unknown>) {
  const lines = [];
  let cursor: string | undefined,
    size = 0;
  for (let i = 0; i < 40; i++) {
    const raw = await call("get_transcript", cursor ? { cursor } : {});
    const row = typeof raw === "string" || Array.isArray(raw) ? { segments: raw } : object(raw);
    const batch = plaudLines(row.segments ?? row.transcript ?? row.text);
    check(
      lines.length + batch.length <= 20000 &&
        (size += bytes(batch)) <= JSON_LIMIT &&
        (!cursor || cursor !== row.next_cursor),
    );
    lines.push(...batch);
    if (!row.next_cursor) return lines;
    cursor = field(row.next_cursor, 4096);
  }
  throw new Error("Too many transcript pages.");
}
export function plaud(port: McpTransport): RecorderAdapter {
  const client = mcp(port, plaudTools);
  return {
    descriptor: descriptor("plaud-mcp"),
    close: client.close,
    async list(q, signal) {
      const { limit, index } = page(q);
      const v = await client.call(
        "list_files",
        {
          page: index,
          page_size: limit,
          ...(q.start ? { date_from: q.start } : {}),
          ...(q.end ? { date_to: q.end } : {}),
        },
        signal,
      );
      const files = list(Array.isArray(v) ? v : (object(v).files ?? object(v).data));
      const items = files.map(object).map((x) => ({ kind: "files", externalId: field(x.id) }));
      return { items, next: files.length === limit ? String(index + 1) : undefined };
    },
    async read(ref, selection = {}, signal) {
      pathId(ref.externalId);
      const call = (name: string, extra?: Fields) =>
        client.call(name, { file_id: ref.externalId, ...extra }, signal);
      const file = object(await call("get_file")),
        title = field(file.name ?? "Plaud recording", 200);
      check(file.id === ref.externalId);
      const available =
        file.source_list == null || list(file.source_list).some((x) => object(x).data_type === "transaction");
      const segments =
        selection.transcript !== false && file.transcript !== false && available
          ? await readPlaudTranscript(call)
          : [];
      const notes = file.note_list == null || list(file.note_list).length;
      const summary =
        selection.summary !== false && file.summary !== false && notes
          ? minutes(title, plaudNoteText(await call("get_note")))
          : null;
      if (!summary && !segments.length) return null;
      return recording("plaud", "files", file.id, title, file.start_at ?? file.created_at, {
        segments,
        summary,
        duration: plaudSeconds(file.duration),
      });
    },
  };
}
