import type { Written } from "./languages";
import type { Language } from "./types";

/** Sorts and prepares a new record as soon as its transcript is there. Every condition that is set must hold; every action that is set runs. */
export type Flow = {
  kind: "flow";
  /** Any of these, in the file name or the transcript. Empty: no such condition. */ words: string[];
  media: "any" | "audio" | "video"; spoken: Language | null;
  folder: string | null; template: string | null; minutesLanguage: Written | null; translate: Written | null;
};
/** Clears out old records once a day: into the trash, or out of it for good. */
export type Sweep = { kind: "sweep"; what: "records" | "trash"; days: number; /** Only here and in the folders inside. null: everywhere. */ folder: string | null };
export type Rule<B extends Flow | Sweep = Flow | Sweep> = { id: string; name: string; enabled: boolean; createdAt: number; body: B };

export const MAX_RULES = 50, MAX_RULE_WORDS = 20;
export const SWEEP_DAYS = [7, 30, 60, 90, 180, 365, 730] as const;
export const acts = (f: Flow) => Boolean(f.folder || f.template || f.minutesLanguage || f.translate);

export function matches(f: Flow, m: { filename: string; contentType: string; language: Language; text: string }): boolean {
  const said = `${m.filename}\n${m.text}`.toLowerCase();
  return (f.media === "any" || m.contentType.startsWith("video/") === (f.media === "video")) && (f.spoken === null || f.spoken === m.language) && (!f.words.length || f.words.some((w) => said.includes(w.toLowerCase())));
}
