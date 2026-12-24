import { descriptor } from "../../catalog";
import { page, pathId, rest } from "../../http";
import { check, field, list, minutes, object, recording, transcript } from "../../normalize";
import type { HttpTransport } from "../../ports";
import type { RecorderAdapter } from "../../types";

export function omiRecording(value: unknown, kind = "conversations") {
  const v = object(value);
  if (v.discarded === true) return null;
  const s = object(v.structured ?? v),
    title = field(s.title || s.headline || "Omi " + kind, 200, "title");
  const segments = transcript(v.transcript_segments);
  const bullets = [
    ...list(s.decisions_made ?? []),
    ...list(s.events ?? []).map((e) => object(e).description ?? object(e).title),
  ];
  const summary = minutes(title, s.overview ?? s.content, bullets, s.action_items);
  if (!segments.length && !summary) return null;
  const duration =
    typeof v.started_at === "string" && typeof v.finished_at === "string"
      ? (Date.parse(v.finished_at) - Date.parse(v.started_at)) / 1000
      : null;
  return recording("omi", kind, v.id, title, v.started_at ?? v.created_at ?? v.date, {
    segments,
    summary,
    duration,
    language: v.language,
  });
}
function collection(kind = "conversations") {
  check(["conversations", "memories", "daily-summaries"].includes(kind), "Unknown Omi collection.");
  return kind;
}
export function omi(token: string, http: HttpTransport = fetch): RecorderAdapter {
  const get = rest("https://api.omi.me/v1/dev/user/", token, http);
  return {
    descriptor: descriptor("omi-rest"),
    async list(q, signal) {
      const kind = collection(q.kind),
        { limit, index, dates } = page(q, 0);
      const v = await get(
        kind,
        { limit: String(limit), offset: String(index), ...(kind === "memories" ? {} : dates) },
        signal,
      );
      const rows = list(kind === "daily-summaries" ? object(v).summaries : v);
      const items = rows.map(object).map((r) => ({ kind, externalId: field(r.id) }));
      return { items, next: items.length === limit ? String(index + limit) : undefined };
    },
    async read(ref, selection = {}, signal) {
      const kind = collection(ref.kind);
      const params: Record<string, string> = {};
      if (kind === "conversations") params.include_transcript = String(selection.transcript !== false);
      const row = object(await get(kind + "/" + pathId(ref.externalId), params, signal));
      check(row.id === ref.externalId);
      const result = omiRecording(row, kind);
      if (!result) return null;
      if (selection.transcript === false) {
        result.segments = [];
        result.speakers = {};
      }
      if (selection.summary === false) result.summary = null;
      return result.segments.length || result.summary ? result : null;
    },
  };
}
