export type VocabularyWord = { id: string; word: string; createdAt: number };
export const MAX_WORDS = 1000,
  MAX_WORD = 50;
/** Above this many, the speech recognition bills every recording as at least 20 seconds. */
export const MANY_WORDS = 100;
/** What the speech recognition accepts: up to 50 characters and 5 words, without brackets or backslashes. */
export const isWord = (w: string) =>
  w.length > 0 && w.length <= MAX_WORD && !/[<>{}[\]\\\p{Cc}]/u.test(w) && w.split(/\s+/).length <= 5;
/** Reads one word from each line, or the first column of a CSV file. */
export const parseWords = (text: string) => [
  ...new Set(
    text
      .replace(/^\ufeff/, "")
      .split(/\r?\n/)
      .map((l) =>
        (/^\s*"((?:[^"]|"")*)"/.exec(l)?.[1]?.replaceAll('""', '"') ?? l.split(/[,\t]/)[0]!)
          .trim()
          .replace(/\s+/g, " "),
      )
      .filter(Boolean),
  ),
];

export type TranslationState = {
  language: string;
  status: "working" | "ready" | "failed";
  error: string | null;
  /** Lines not translated yet. */ missing: number;
  /** When it was last started. */ at: number;
};
export type Translation = TranslationState & { lines: Record<number, string> };
