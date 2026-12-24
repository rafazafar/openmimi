import type { Segment } from "./meetings";

export const INSIGHT_KINDS = ["highlight", "question", "risk", "suggestion"] as const;
/** Something the AI noticed. `segment` is the line that shows it. */
export type Insight = { kind: (typeof INSIGHT_KINDS)[number]; text: string; segment: number | null };

export type Talk = {
  speaker: string;
  seconds: number;
  /** Of all speech, 0 to 1. */ share: number;
  turns: number;
  /** The longest stretch without anyone else speaking. */ longest: { start: number; seconds: number };
  /** Words a minute for languages written with spaces, characters a minute for the rest. */
  pace: { value: number; unit: "words" | "characters" };
  spans: [start: number, end: number][];
};
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g;

/** Who spoke when, measured from the transcript. */
export function talk(
  segments: Segment[],
  duration: number | null,
): { total: number; silence: number; quiet: [number, number][]; speakers: Talk[] } {
  const total = Math.max(duration ?? 0, segments.at(-1)?.end ?? 0),
    quiet: [number, number][] = [],
    by = new Map<string, Talk & { words: number; characters: number }>();
  let heard = 0,
    turn = { speaker: "", start: 0, seconds: 0 };
  for (const s of segments) {
    if (s.start > heard) quiet.push([heard, s.start]);
    heard = Math.max(heard, s.end);
    const t = by.get(s.speaker) ?? {
        speaker: s.speaker,
        seconds: 0,
        share: 0,
        turns: 0,
        longest: { start: s.start, seconds: 0 },
        pace: { value: 0, unit: "words" },
        spans: [],
        words: 0,
        characters: 0,
      },
      spoke = Math.max(0, s.end - s.start);
    by.set(s.speaker, t);
    if (turn.speaker !== s.speaker) {
      turn = { speaker: s.speaker, start: s.start, seconds: 0 };
      t.turns++;
    }
    turn.seconds += spoke;
    t.seconds += spoke;
    t.spans.push([s.start, s.end]);
    if (turn.seconds > t.longest.seconds) t.longest = { start: turn.start, seconds: turn.seconds };
    t.characters += s.text.match(CJK)?.length ?? 0;
    t.words += s.text.replace(CJK, " ").match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu)?.length ?? 0;
  }
  if (total > heard) quiet.push([heard, total]);
  const spoken = [...by.values()].reduce((s, t) => s + t.seconds, 0) || 1;
  const speakers = [...by.values()]
    .map(({ words, characters, ...t }): Talk => {
      // Mixed speech counts in whichever unit covers more of it. A word is about two Japanese characters long.
      const minutes = t.seconds / 60 || 1,
        unit = characters > words * 2 ? "characters" : "words";
      return {
        ...t,
        share: t.seconds / spoken,
        pace: {
          unit,
          value: Math.round((unit === "words" ? words + characters / 2 : characters + words * 2) / minutes),
        },
      };
    })
    .sort((a, b) => b.seconds - a.seconds);
  return { total, silence: quiet.reduce((s, [a, b]) => s + b - a, 0), quiet, speakers };
}
