import type { Fact } from "./knowledge";
import { isWord } from "./words";

/** What a project tells the AI about itself. */
export type Project = {
  brief: string;
  /** Names and terms, as they are written. */ words: string[];
  /** Which version this is. */ rev: number;
};
/** The words go into every request about the project, so there is less room than in My Vocabulary. */
export const MAX_BRIEF = 4000,
  MAX_PROJECT_WORDS = 200;
/** Each word once, whatever way it is capitalized, where and as it was first written. */
export function distinct(words: string[]) {
  const seen = new Set<string>();
  return words.filter((w) => {
    const k = w.toLowerCase();
    return !seen.has(k) && seen.add(k);
  });
}
export const areWords = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= MAX_PROJECT_WORDS && v.every((w) => typeof w === "string" && isWord(w));

/** Prioritize canonical spellings over alternatives when the speech provider has a limit. */
export function projectWords(words: string[], references: Fact[]) {
  return distinct(
    [
      ...words,
      ...references.map((f) => f.title),
      ...references.flatMap((f) => [...(f.aliases ?? []), f.pronunciation ?? ""]),
    ].filter(isWord),
  ).slice(0, MAX_PROJECT_WORDS);
}
