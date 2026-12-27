import { changeLines, mergeLines } from "../../shared/contracts/transcript";
import { meetingEdit, speakerEdit, segmentEdit } from "../../shared/contracts/meetings";
import { send, endpoint } from "./contract";
import { type Language, type Meeting } from "../../shared/meetings";
import { call, read } from "./transport";

export const meetingsApi = {
  /** Where to send sound for a live transcript. Works once. */
  live: async (language: Language) =>
    ((await (await call("/live", "POST", { language })).json()) as { url: string }).url,
  /** Makes a record from a link. */
  fromLink: async (url: string, language: Language, folderId: string | null) =>
    ((await (await call("/links", "POST", { url, language, folderId })).json()) as { id: string }).id,
  move: (id: string, folderId: string | null) =>
    send(meetingEdit, endpoint(meetingEdit.path, { id }), { folderId }),
  get: (id: string) => read<Meeting>(`/meetings/${id}`),
  rename: (id: string, title: string) => send(meetingEdit, endpoint(meetingEdit.path, { id }), { title }),
  nameSpeaker: (id: string, speaker: string, name: string, personId?: string | null) =>
    send(speakerEdit, endpoint(speakerEdit.path, { id, speaker }), {
      name,
      ...(personId ? { personId } : {}),
    }),
  editSegment: (id: string, idx: number, change: { text: string; speaker: string }) =>
    send(segmentEdit, endpoint(segmentEdit.path, { id, idx }), change),
  transcribe: (id: string, language: Language) => call(`/meetings/${id}/transcribe`, "POST", { language }),
  /** Changes many lines at once, and tells how many still read as `was`. */
  changeLines: async (id: string, lines: { idx: number; was: string; text: string }[]) =>
    (await send(changeLines, endpoint(changeLines.path, { id }), { lines })).changed,
  /** Joins a line with the one above it, or all neighbouring lines by the same speaker. */
  merge: async (id: string, idx?: number) =>
    (await send(mergeLines, endpoint(mergeLines.path, { id }), { idx })).merged,
  insights: (id: string) => call(`/meetings/${id}/insights`, "POST"),
  remove: (id: string) => call(`/meetings/${id}`, "DELETE"),
};
