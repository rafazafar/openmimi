import { type Language, LANGUAGES } from "../shared/meetings";
import { type Written, WRITTEN } from "../shared/languages";
import { spokenName, T } from "./prefs";

export const languageChoices = () =>
  (Object.keys(LANGUAGES) as Language[]).map((l) => [l, spokenName(l)] as const);

type Options = { empty?: string | null; bilingual?: boolean };

export function writtenChoices({
  empty = T("Follow transcript", "文字起こしに合わせる"),
  bilingual = false,
}: Options = {}) {
  const choices: (readonly [string, string])[] = [];
  if (empty !== null) choices.push(["", empty]);
  if (bilingual) choices.push(["pair", T("English + Japanese", "英語＋日本語")]);
  for (const key of Object.keys(WRITTEN) as Written[]) choices.push([key, WRITTEN[key][1]]);
  return choices;
}
