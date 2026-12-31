import { summaryText } from "./minutes";
import type { Meeting, Segment } from "./meetings";

export type Word = {
  text: string;
  start: number | null;
  end: number | null;
  type: string;
  speaker_id?: string | null;
};

const SENTENCE_END = /[。．！？!?.]["'」』）)]*\s*$/;
const PAUSE = 1.5,
  COMFORTABLE = 90,
  LONGEST = 400;

/** Groups timed words into readable paragraphs: one speaker each, split at sentence ends. */
export function toSegments(words: Word[], splitPauses = false): Segment[] {
  const out: Segment[] = [];
  let cur: Segment | null = null;
  for (const w of words) {
    if (w.type === "audio_event" || !w.text) continue;
    if (w.type === "spacing" || !w.text.trim()) {
      if (cur) cur.text += w.text;
      continue;
    }
    const start: number = w.start ?? cur?.end ?? 0,
      end = Math.max(w.end ?? start, start);
    const speaker: string = w.speaker_id ?? cur?.speaker ?? "speaker_0";
    const ended = cur !== null && SENTENCE_END.test(cur.text);
    const split =
      cur === null ||
      speaker !== cur.speaker ||
      (splitPauses && start - cur.end >= PAUSE) ||
      cur.text.length >= LONGEST ||
      (ended && (cur.text.length >= COMFORTABLE || start - cur.end >= PAUSE));
    if (split || cur === null) {
      cur = { idx: out.length, speaker, start, end, text: w.text };
      out.push(cur);
    } else {
      cur.text += w.text;
      cur.end = Math.max(cur.end, end);
    }
  }
  for (const s of out) s.text = s.text.trim();
  return out;
}

/** Words the app adds around what people said. */
export const ENGLISH = { speaker: (n: number) => `Speaker ${n}`, transcript: "Transcript" };
export type Words = typeof ENGLISH;

export function speakerName(names: Record<string, string>, id: string, words: Words = ENGLISH): string {
  const n = /^speaker_(\d+)$/.exec(id);
  return names[id] ?? (n ? words.speaker(Number(n[1]) + 1) : id);
}

export function speakerIds(segments: readonly Pick<Segment, "speaker">[]) {
  return [...new Set(segments.map((s) => s.speaker))].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
}

export function clock(seconds: number): string {
  const s = Math.floor(seconds),
    h = Math.floor(s / 3600),
    m = Math.floor(s / 60) % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(s % 60).padStart(2, "0")}`;
}

function srtTime(seconds: number): string {
  const ms = Math.round(seconds * 1000),
    p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

export const EXPORTS = { md: "Markdown with minutes", txt: "Plain text", srt: "Subtitles (SRT)" } as const;
export type ExportFormat = keyof typeof EXPORTS;

/** Clean Markdown recap of just the minutes, ready to paste into chat or email. */
export function exportMinutes(
  m: Pick<Meeting, "id" | "name" | "createdAt" | "summary">,
  origin?: string,
): string {
  if (!m.summary) return "";
  const date = new Date(m.createdAt).toISOString().slice(0, 10),
    link = origin ? `${origin.replace(/\/$/, "")}/m/${m.id}` : "";
  return `# ${m.name}\n\n${date}${link ? ` · ${link}` : ""}\n\n${summaryText(m.summary).trimEnd()}\n`;
}

export function exportMeeting(m: Meeting, format: ExportFormat, words: Words = ENGLISH): string {
  const who = (s: Segment) => speakerName(m.speakers, s.speaker, words);
  if (format === "srt" && m.timed === false) return "";
  if (format === "srt")
    return m.segments
      .map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${who(s)}: ${s.text}\n`)
      .join("\n");
  if (format === "txt")
    return m.segments
      .map((s) => `${m.timed === false ? "" : `[${clock(s.start)}] `}${who(s)}: ${s.text}\n`)
      .join("");
  return (
    `# ${m.name}\n\n${new Date(m.createdAt).toISOString().slice(0, 10)}\n\n` +
    (m.summary ? `${summaryText(m.summary)}\n` : "") +
    (m.segments.length
      ? `## ${words.transcript}\n\n${m.segments.map((s) => `**${who(s)}**${m.timed === false ? "" : ` (${clock(s.start)})`}\n\n${s.text}\n`).join("\n")}`
      : "")
  );
}

/** At a cut, a word ending belongs to the left part and a word starting to the right. */
export function mergeTracks(
  inputs: { track: import("./runner").Track; words: Word[]; speaker_names?: Record<string, string> | null }[],
) {
  const speaker_names: Record<string, string> = {},
    segments: Segment[] = [];
  let audio_duration_secs = 0;
  for (const { track, words, speaker_names: names } of inputs) {
    if (track.person) speaker_names[track.person.id] = track.person.name;
    else Object.assign(speaker_names, names);
    const last = track.parts.at(-1)!;
    audio_duration_secs = Math.max(audio_duration_secs, last.at + last.length);
    const time = (value: number | null, end = false) => {
      if (value === null) return null;
      let lo = 0,
        hi = track.parts.length;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1,
          from = track.parts[mid]!.from;
        if (from < value || (!end && from === value)) lo = mid;
        else hi = mid;
      }
      const p = track.parts[lo]!;
      return p.at + Math.max(0, Math.min(p.length, value - p.from));
    };
    const mapped = words.map((w) => ({
      ...w,
      start: time(w.start),
      end: time(w.end, true),
      speaker_id: track.person?.id ?? w.speaker_id,
    }));
    // Group each voice independently so simultaneous speech cannot split a sentence into alternating words.
    segments.push(...toSegments(mapped, true));
  }
  segments.sort((a, b) => a.start - b.start).forEach((s, i) => (s.idx = i));
  return { segments, speaker_names, audio_duration_secs };
}
