import type { Written } from "./languages";
import type { Language } from "./meetings";

/** Sorts and prepares a record as soon as its transcript is there, or, with `inside`, once it is in that folder. Every condition that is set must hold; every action that is set runs. */
export type Flow = {
  kind: "flow";
  /** Only records that arrive in this folder, new or moved, whoever made them. null: new records of the person who made the rule. */ inside:
    string | null;
  /** Any of these, in the file name or the transcript. Empty: no such condition. */ words: string[];
  media: "any" | "audio" | "video";
  spoken: Language | null;
  folder: string | null;
  /** Generate minutes, with the template and language below. null there: automatic. */ minutes: boolean;
  template: string | null;
  minutesLanguage: Written | null;
  translate: Written | null;
};
/** Clears out old records once a day: into the trash, or out of it for good. */
export type Sweep = {
  kind: "sweep";
  what: "records" | "trash";
  days: number;
  /** Only here and in the folders inside. null: everywhere. */ folder: string | null;
};
export type Rule<B extends Flow | Sweep = Flow | Sweep> = {
  id: string;
  name: string;
  enabled: boolean;
  createdAt: number;
  body: B;
};

export const MAX_RULES = 50,
  MAX_RULE_WORDS = 20;
export const SWEEP_DAYS = [7, 30, 60, 90, 180, 365, 730] as const;
export const acts = (f: Flow) => Boolean(f.folder || f.minutes || f.translate);

export function matches(
  f: Flow,
  m: { filename: string; contentType: string; language: Language; text: string },
): boolean {
  const said = `${m.filename}\n${m.text}`.toLowerCase();
  return (
    (f.media === "any" || m.contentType.startsWith(f.media + "/")) &&
    (f.spoken === null || f.spoken === m.language) &&
    (!f.words.length || f.words.some((w) => said.includes(w.toLowerCase())))
  );
}
