import { type Language, type Meeting } from "../../shared/types";
import { call, read } from "./transport";

export const meetingsApi = {
  /** Where to send sound for a live transcript. Works once. */
  live: async (language: Language) =>
    ((await (await call("/live", "POST", { language })).json()) as { url: string }).url,
  /** Makes a record from a link. */
  fromLink: async (url: string, language: Language, folderId: string | null) =>
    ((await (await call("/links", "POST", { url, language, folderId })).json()) as { id: string }).id,
  move: (id: string, folderId: string | null) => call(`/meetings/${id}`, "PATCH", { folderId }),
  get: (id: string) => read<Meeting>(`/meetings/${id}`),
  rename: (id: string, title: string) => call(`/meetings/${id}`, "PATCH", { title }),
  nameSpeaker: (id: string, speaker: string, name: string) =>
    call(`/meetings/${id}/speakers/${encodeURIComponent(speaker)}`, "PUT", { name }),
  editSegment: (id: string, idx: number, change: { text: string; speaker: string }) =>
    call(`/meetings/${id}/segments/${idx}`, "PATCH", change),
  transcribe: (id: string, language: Language) => call(`/meetings/${id}/transcribe`, "POST", { language }),
  /** Changes many lines at once, and tells how many still read as `was`. */
  changeLines: async (id: string, lines: { idx: number; was: string; text: string }[]) =>
    ((await (await call(`/meetings/${id}/lines`, "PUT", { lines })).json()) as { changed: number }).changed,
  /** Joins a line with the one above it, or all neighbouring lines by the same speaker. */
  merge: async (id: string, idx?: number) =>
    ((await (await call(`/meetings/${id}/merge`, "POST", { idx })).json()) as { merged: number }).merged,
  insights: (id: string) => call(`/meetings/${id}/insights`, "POST"),
  remove: (id: string) => call(`/meetings/${id}`, "DELETE"),
};
