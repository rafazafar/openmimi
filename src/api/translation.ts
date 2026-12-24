import type { Translation, VocabularyWord } from "../../shared/words";
import { call, read } from "./transport";

export const translationApi = {
  translation: (id: string, language: string) =>
    read<Translation>(`/meetings/${id}/translations/${language}`),
  /** Fills the gaps or, with `again`, starts over. */
  translate: (id: string, language: string, again = false) =>
    call(`/meetings/${id}/translations/${language}${again ? "?again=1" : ""}`, "POST"),
  removeTranslation: (id: string, language: string) =>
    call(`/meetings/${id}/translations/${language}`, "DELETE"),
  words: () => read<VocabularyWord[]>("/vocabulary"),
  /** Tells how many of them were new. */
  addWords: async (words: string[]) =>
    ((await (await call("/vocabulary", "POST", { words })).json()) as { added: number }).added,
  changeWord: (id: string, word: string) => call(`/vocabulary/${id}`, "PUT", { word }),
  removeWord: (id: string) => call(`/vocabulary/${id}`, "DELETE"),
};
