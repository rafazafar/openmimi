import { descriptor } from "../../catalog";
import { bounded, decode, page, pathId, UpstreamError } from "../../http";
import { check, field, list, minutes, object, recording } from "../../normalize";
import type { Fields, HttpTransport } from "../../ports";
import type { RecorderAdapter } from "../../types";

const base = "https://openapi-api.comu.com/api/kirby/v1/note/";
export function comu(key: string, http: HttpTransport = fetch): RecorderAdapter {
  async function request(path: string, signal?: AbortSignal, body?: Fields) {
    const response = await http(base + path, {
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
      redirect: "manual",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]),
    });
    if (!response.ok) throw new UpstreamError(response.status);
    const result = object(JSON.parse(decode(await bounded(response.body))));
    check(result.success === true);
    return object(result.data);
  }
  async function notes(index: number, limit: number, signal?: AbortSignal, noteId?: string) {
    return request("paging", signal, {
      page: index,
      pageSize: limit,
      noteId,
      trash: false,
      needGenTempAudioUrl: false,
    });
  }
  return {
    descriptor: descriptor("comu-rest"),
    async list(query, signal) {
      const { index, limit } = page(query),
        result = await notes(index, limit, signal);
      const items = list(result.data)
        .map(object)
        .map((note) => ({
          kind: "notes",
          externalId: field(note.noteId),
          title: field(note.title || note.noteId, 200),
        }));
      check(items.length <= limit);
      return {
        items,
        next: items.length && index * limit < Number(result.total) ? String(index + 1) : undefined,
      };
    },
    async read({ externalId, kind }, selection = {}, signal) {
      check(kind === "notes" && !selection.audio);
      const query = "?noteId=" + pathId(externalId);
      const note = list((await notes(1, 1, signal, externalId)).data)
        .map(object)
        .find((n) => n.noteId === externalId);
      if (!note) return null;
      async function detail(path: string) {
        const data = await request(path + query, signal);
        check(data.noteId === externalId);
        return data;
      }
      const lines =
        selection.transcript === false ? [] : list((await detail("queryTranscribeResult")).asrResultVO ?? []);
      const segments = lines.map(object).map((l) => ({
        text: l.content,
        speaker: l.speakerId || l.speakerUid || "unknown",
        name: l.speakerName || undefined,
        start: l.startTimeMs == null ? undefined : Number(l.startTimeMs) / 1000,
        end: l.endTimeMs == null ? undefined : Number(l.endTimeMs) / 1000,
      }));
      const summary = selection.summary === false ? null : (await detail("querySummary")).noteSummaryDetailVO;
      const title = field(note.title || note.noteId, 200);
      const text = summary && object(summary).summaryContent;
      if (!segments.length && !text) return null;
      return recording("comu", kind, externalId, title, note.startTime ?? note.createTime, {
        segments,
        summary: text ? minutes(title, text) : null,
      });
    },
  };
}
