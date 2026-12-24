import type { Segment } from "./meetings";

export const COLORS = ["red", "orange", "yellow", "green", "blue", "purple"] as const;
export type Color = (typeof COLORS)[number];
export const isColor = (v: unknown): v is Color => (COLORS as readonly unknown[]).includes(v);

export type BookmarkKind = { id: string; name: string; color: Color };
/** Kinds every workspace has, with the English and Japanese name. */
export const BUILT_IN_KINDS = [
  { id: "key", name: ["Key point", "重要"], color: "red" },
  { id: "todo", name: ["To-do", "タスク"], color: "blue" },
  { id: "project", name: ["Project", "プロジェクト"], color: "yellow" },
] as const satisfies readonly { id: string; name: readonly [string, string]; color: Color }[];
export const MAX_KINDS = 30;

type Made = { id: string; userId: string | null; createdAt: number };
export type Bookmark = Made & { kind: string; at: number; note: string };
export type Highlight = Made & { idx: number; at: number; start: number; quote: string; color: Color };
export type Comment = Made & {
  parentId: string | null;
  at: number | null;
  quote: string | null;
  text: string;
  edited: boolean;
};
export type Attachment = Made & { name: string; type: string; size: number };
export type Notes = {
  bookmarks: Bookmark[];
  highlights: Highlight[];
  comments: Comment[];
  attachments: Attachment[];
};
export const MAX_ATTACHMENT = 50 * 1024 * 1024;

/** The line spoken at a moment. */
export const lineAt = <S extends Pick<Segment, "start">>(segments: S[], at: number): S | undefined =>
  segments.findLast((s) => s.start <= at + 0.05) ?? segments[0];
/** The line something refers to. A line merged into the one above it leaves a gap in the numbers, which this steps over. */
export const lineOf = <S extends Pick<Segment, "idx">>(segments: S[], idx: number | null): S | undefined =>
  idx === null ? undefined : segments.findLast((s) => s.idx <= idx);

/** Where a quote now is in a changed line, as close as possible to where it was. -1: gone. */
export function findQuote(text: string, quote: string, near: number): number {
  let best = -1;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1))
    if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i;
  return best;
}
const CJK = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
/** What goes between two lines that become one: a space, except next to Japanese or Chinese. */
export const joint = (a: string, b: string) => (CJK.test(a.at(-1) ?? "") || CJK.test(b[0] ?? "") ? "" : " ");
/** Joins each run of lines by one speaker. Returns what is left and which lines went into which, with how far their text moved. */
export function mergeLines(segments: Segment[], join: (above: Segment, s: Segment) => boolean) {
  const lines: Segment[] = [],
    moved: { idx: number; into: number; by: number }[] = [];
  for (const s of segments) {
    const above = lines.at(-1);
    if (above && join(above, s)) {
      const by = above.text.length + joint(above.text, s.text).length;
      moved.push({ idx: s.idx, into: above.idx, by });
      above.text += joint(above.text, s.text) + s.text;
      above.end = Math.max(above.end, s.end);
    } else lines.push({ ...s });
  }
  return { lines, moved };
}
export const MAX_LINE = 20_000;
