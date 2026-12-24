import type { BookmarkKind, Color } from "../../shared/notes";
import { call, read } from "./transport";

export const notesApi = {
  kinds: () => read<BookmarkKind[]>("/bookmarks"),
  makeKind: (k: Omit<BookmarkKind, "id">) => call("/bookmarks", "POST", k),
  changeKind: (id: string, k: Omit<BookmarkKind, "id">) => call(`/bookmarks/${id}`, "PUT", k),
  removeKind: (id: string) => call(`/bookmarks/${id}`, "DELETE"),
  bookmark: async (id: string, kind: string, at: number, note?: string) =>
    ((await (await call(`/meetings/${id}/bookmarks`, "POST", { kind, at, note })).json()) as { id: string })
      .id,
  changeBookmark: (id: string, item: string, change: { kind?: string; note?: string }) =>
    call(`/meetings/${id}/bookmarks/${item}`, "PATCH", change),
  removeBookmark: (id: string, item: string) => call(`/meetings/${id}/bookmarks/${item}`, "DELETE"),
  highlight: (id: string, color: Color, parts: { idx: number; start: number; quote: string }[]) =>
    call(`/meetings/${id}/highlights`, "POST", { color, parts }),
  changeHighlight: (id: string, item: string, color: Color) =>
    call(`/meetings/${id}/highlights/${item}`, "PATCH", { color }),
  removeHighlight: (id: string, item: string) => call(`/meetings/${id}/highlights/${item}`, "DELETE"),
  comment: (id: string, c: { text: string; at?: number; quote?: string; parentId?: string }) =>
    call(`/meetings/${id}/comments`, "POST", c),
  changeComment: (id: string, item: string, text: string) =>
    call(`/meetings/${id}/comments/${item}`, "PATCH", { text }),
  removeComment: (id: string, item: string) => call(`/meetings/${id}/comments/${item}`, "DELETE"),
  attach: (id: string, file: File) =>
    call(`/meetings/${id}/attachments?name=${encodeURIComponent(file.name)}`, "POST", file),
  detach: (id: string, item: string) => call(`/meetings/${id}/attachments/${item}`, "DELETE"),
};
