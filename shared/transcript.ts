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
export function toSegments(words: Word[]): Segment[] {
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
