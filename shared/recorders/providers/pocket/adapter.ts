import { descriptor } from "../../catalog";
import { https, page, pathId, rest } from "../../http";
import { check, field, list, minutes, object, recording, transcript } from "../../normalize";
import type { HttpTransport } from "../../ports";
import type { NormalizedAudio, RecorderAdapter, Selection } from "../../types";

export async function verifyPocket(
  secret: string,
  timestamp: string,
  signature: string,
  raw: Uint8Array,
  now = Date.now(),
) {
  if (
    !secret ||
    !/^\d{13}$/.test(timestamp) ||
    Math.abs(now - Number(timestamp)) > 300000 ||
    !/^[a-f\d]{64}$/i.test(signature)
  )
    return false;
  const bytes = new Uint8Array(14 + raw.length),
    encode = new TextEncoder();
  bytes.set(encode.encode(timestamp + "."));
  bytes.set(raw, 14);
  const key = await crypto.subtle.importKey(
    "raw",
    encode.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const mac = Uint8Array.from(signature.match(/../g)!, (v) => parseInt(v, 16));
  return crypto.subtle.verify("HMAC", key, mac, bytes);
}

function pocketSummary(title: string, input: unknown, id?: string) {
  if (input == null) return null;
  const rows = Array.isArray(input)
    ? input
    : "v2" in object(input) || "summary" in object(input)
      ? [input]
      : Object.values(object(input));
  const row = rows
    .map(object)
    .find(
      (r) =>
        (!id || r.summarizationId === id || r.id === id) &&
        (!r.processingStatus || r.processingStatus === "completed"),
    );
  if (!row) return null;
  const s = object(row),
    v = object(s.v2 ?? s);
  if (typeof v.summary === "string") return minutes(title, v.summary, v.bullet_points, v.action_items);
  const summary = object(v.summary ?? v),
    actions = v.actionItems ?? v.action_items;
  return minutes(
    title,
    summary.markdown,
    summary.bulletPoints ?? summary.bullet_points,
    Array.isArray(actions) ? actions : object(actions ?? {}).actionItems,
  );
}
function revision(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= Date.now())
    return new Date(value).toISOString();
  return typeof value === "string" ? value : undefined;
}
export function pocketRecording(value: unknown, selection: Selection = {}, audio?: NormalizedAudio) {
  const v = object(value),
    title = field(v.title || "Pocket recording", 200, "title");
  const lines = v.transcript;
  const segments =
    selection.transcript === false
      ? []
      : transcript(
          lines && typeof lines === "object" && !Array.isArray(lines) ? object(lines).segments : lines,
        );
  const speakers = Object.fromEntries(
    Object.entries(object(v.speakers ?? {})).map(([key, who]) => [
      key,
      typeof who === "string" ? who : object(who).name,
    ]),
  );
  const summary =
    selection.summary === false ? null : pocketSummary(title, v.summarizations, selection.summaryId);
  if (!segments.length && !summary && !audio) return null;
  const data = {
    segments,
    speakers,
    summary,
    revision: revision(v.updated_at ?? v.updatedAt ?? v.timestamp),
    language: v.language,
    duration: v.duration,
  };
  return recording(
    "pocket",
    "recordings",
    v.id,
    title,
    v.recording_at ?? v.recordingAt ?? v.created_at ?? v.createdAt,
    data,
    audio,
  );
}
export function pocketEvent(input: unknown) {
  const v = object(input);
  if (
    ![
      "transcription.completed",
      "summary.completed",
      "summary.regenerated",
      "summary.updated",
      "action_items.regenerated",
      "speakers.labeled",
      "transcript.edited",
      "recording.created",
    ].includes(field(v.event))
  )
    return null;
  const item = object(v.recording);
  return pocketRecording({ ...v, ...item, id: field(item.id) });
}

export function pocket(token: string, http: HttpTransport = fetch, now = Date.now): RecorderAdapter {
  const get = rest("https://public.heypocketai.com/api/v1/public/recordings", token, http);
  async function audioUrl(id: string, signal?: AbortSignal, seconds = 3600): Promise<NormalizedAudio> {
    check(Number.isInteger(seconds) && seconds >= 60 && seconds <= 86400);
    const r = object(await get("/" + pathId(id) + "/audio-url", { expires_in: String(seconds) }, signal));
    check(r.success !== false);
    const v = typeof r.data === "string" ? { url: r.data } : object(r.data ?? r);
    return {
      kind: "url",
      url: https(field(v.audio_url ?? v.url ?? v.download_url, 8192)),
      expiresAt: now() + seconds * 1000,
      refresh: () => audioUrl(id, signal, seconds),
    };
  }
  return {
    descriptor: descriptor("pocket-rest"),
    async list(q, signal) {
      const { limit, index, dates } = page(q);
      const r = object(
        await get(
          "",
          {
            page: String(index),
            limit: String(limit),
            ...dates,
            ...(q.tags ? { tag_ids: q.tags.join(",") } : {}),
          },
          signal,
        ),
      );
      check(r.success !== false);
      const p = object(r.pagination),
        items = list(r.data)
          .map(object)
          .map((x) => ({ kind: "recordings", externalId: field(x.id) }));
      const more = p.has_more ?? p.has_next ?? p.hasNext ?? index < Number(p.total_pages ?? p.totalPages);
      return { items, next: more ? String(index + 1) : undefined };
    },
    async read(ref, selection = {}, signal) {
      const r = object(
        await get(
          "/" + pathId(ref.externalId),
          {
            include_transcript: String(selection.transcript !== false),
            include_summarizations: String(selection.summary !== false),
            ...(selection.summaryId ? { summarization_id: selection.summaryId } : {}),
          },
          signal,
        ),
      );
      check(r.success === true && object(r.data).id === ref.externalId, "Invalid Pocket response.");
      return pocketRecording(
        r.data,
        selection,
        selection.audio ? await audioUrl(ref.externalId, signal) : undefined,
      );
    },
  };
}
