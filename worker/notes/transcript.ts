import type { LineChange } from "../../shared/contracts/transcript";
import { MAX_LINE, mergeLines } from "../../shared/notes";
import type { Segment } from "../../shared/meetings";
import { getSegments } from "../db";
import { bad } from "../http";
import { dropTranslated } from "../words";
import * as repo from "./repository";
import { settleHighlights } from "./highlights";
export async function editLines(db: D1Database, id: string, lines: LineChange[]) {
  // Count transcript rows only. D1 also counts trigger writes in meta.changes.
  const { results } = await repo.editLines(db, JSON.stringify(lines), id);
  await settleHighlights(db, id);
  await dropTranslated(
    db,
    id,
    lines.map((l) => l.idx),
  ).run();
  return { changed: results.length };
}
export async function merge(DB: D1Database, id: string, idx?: number) {
  const before = await getSegments(DB, id);
  if (idx !== undefined && !before.slice(1).some((s) => s.idx === idx))
    throw bad("There is no line above this one.");
  const { lines, moved } = mergeLines(
      before,
      (above, s: Segment) =>
        above.text.length + s.text.length < MAX_LINE &&
        (idx === undefined ? above.speaker === s.speaker : s.idx === idx),
    ),
    kept = JSON.stringify(lines.filter((l) => moved.some((m) => m.into === l.idx)));
  if (moved.length) await repo.commitMerge(DB, id, moved, kept);
  return { merged: moved.length };
}
