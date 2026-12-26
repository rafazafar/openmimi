import { dropTranslated } from "../words";
import { type BookmarkKind, type Color, type mergeLines } from "../../shared/notes";
import type { Segment } from "../../shared/meetings";
export function hasKind(db: D1Database, id: string) {
  return db.prepare("SELECT 1 FROM bookmark_kinds WHERE id = ?").bind(id).first();
}
export function addBookmark(
  db: D1Database,
  id: string,
  meetingId: string,
  owner: string | null,
  kind: string,
  at: number,
  note: string,
  now: number,
) {
  return db
    .prepare("INSERT INTO bookmarks VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, meetingId, owner, kind, at, note, now)
    .run();
}
export function changeBookmark(
  db: D1Database,
  kind: string | null,
  note: string | null,
  item: string,
  id: string,
) {
  return db
    .prepare(
      "UPDATE bookmarks SET kind = COALESCE(?, kind), note = COALESCE(?, note) WHERE id = ? AND meeting_id = ?",
    )
    .bind(kind, note, item, id)
    .run();
}
export function deleteBookmark(db: D1Database, item: string, id: string) {
  return db.prepare("DELETE FROM bookmarks WHERE id = ? AND meeting_id = ?").bind(item, id).run();
}
export function changeColor(db: D1Database, color: Color, item: string, id: string) {
  return db
    .prepare("UPDATE highlights SET color = ? WHERE id = ? AND meeting_id = ?")
    .bind(color, item, id)
    .run();
}
export function deleteHighlight(db: D1Database, item: string, id: string) {
  return db.prepare("DELETE FROM highlights WHERE id = ? AND meeting_id = ?").bind(item, id).run();
}
export function reply(
  db: D1Database,
  made: string,
  id: string,
  owner: string | null,
  words: string,
  now: number,
  parent: string,
) {
  return db
    .prepare(
      "INSERT INTO comments (id, meeting_id, user_id, parent_id, at, text, created_at) SELECT ?1, ?2, ?3, COALESCE(parent_id, id), at, ?4, ?5 FROM comments WHERE id = ?6 AND meeting_id = ?2",
    )
    .bind(made, id, owner, words, now, parent)
    .run();
}
export function comment(
  db: D1Database,
  made: string,
  id: string,
  owner: string | null,
  at: number | null,
  quote: string | null,
  words: string,
  now: number,
) {
  return db
    .prepare(
      "INSERT INTO comments (id, meeting_id, user_id, at, quote, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(made, id, owner, at, quote, words, now)
    .run();
}
export function editComment(db: D1Database, words: string, item: string, id: string, owner: string | null) {
  return db
    .prepare("UPDATE comments SET text = ?, edited = 1 WHERE id = ? AND meeting_id = ? AND user_id IS ?")
    .bind(words, item, id, owner)
    .run();
}
export function deleteComment(db: D1Database, item: string, id: string, owner: string | null, level: number) {
  return db
    .prepare("DELETE FROM comments WHERE id = ? AND meeting_id = ? AND (user_id IS ? OR ? = 2)")
    .bind(item, id, owner, level)
    .run();
}
export function addAttachment(
  db: D1Database,
  made: string,
  id: string,
  owner: string | null,
  name: string,
  mediaType: string,
  length: number,
  now: number,
) {
  return db
    .prepare("INSERT INTO attachments VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(made, id, owner, name, mediaType, length, now)
    .run();
}
export function getAttachment(db: D1Database, item: string, id: string) {
  return db
    .prepare("SELECT name, type FROM attachments WHERE id = ? AND meeting_id = ?")
    .bind(item, id)
    .first<{ name: string; type: string }>();
}
export function deleteAttachment(db: D1Database, item: string, id: string) {
  return db.prepare("DELETE FROM attachments WHERE id = ? AND meeting_id = ?").bind(item, id).run();
}
export function editLines(db: D1Database, lines: string, id: string) {
  return db
    .prepare(
      "UPDATE segments SET text = v.value->>'text' FROM json_each(?) v WHERE meeting_id = ? AND idx = v.value->>'idx' AND segments.text = v.value->>'was' RETURNING idx",
    )
    .bind(lines, id)
    .all();
}
export function kinds(db: D1Database) {
  return db.prepare("SELECT id, name, color FROM bookmark_kinds ORDER BY created_at").all<BookmarkKind>();
}
export function addKind(db: D1Database, id: string, name: string, color: Color, now: number, max: number) {
  return db
    .prepare("INSERT INTO bookmark_kinds SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM bookmark_kinds) < ?")
    .bind(id, name, color, now, max)
    .run();
}
export function updateKind(db: D1Database, name: string, color: Color, id: string) {
  return db.prepare("UPDATE bookmark_kinds SET name = ?, color = ? WHERE id = ?").bind(name, color, id).run();
}
export function replaceHighlights(
  DB: D1Database,
  id: string,
  owner: string | null,
  color: Color,
  parts: { s: Segment; quote: string; start: number }[],
) {
  return DB.batch(
    parts.flatMap(({ s, quote, start }) => [
      // A new highlight replaces those it covers.
      DB.prepare(
        "DELETE FROM highlights WHERE meeting_id = ? AND idx = ? AND start < ? AND start + length(quote) > ?",
      ).bind(id, s.idx, start + quote.length, start),
      DB.prepare("INSERT INTO highlights VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
        crypto.randomUUID(),
        id,
        owner,
        s.idx,
        s.start,
        start,
        quote,
        color,
        Date.now(),
      ),
    ]),
  );
}
export async function deleteKind(DB: D1Database, id: string) {
  await DB.batch([
    DB.prepare("UPDATE bookmarks SET kind = 'key' WHERE kind = ?").bind(id),
    DB.prepare("DELETE FROM bookmark_kinds WHERE id = ?").bind(id),
  ]);
}

export function commitMerge(
  DB: D1Database,
  id: string,
  moved: ReturnType<typeof mergeLines>["moved"],
  kept: string,
) {
  return DB.batch([
    DB.prepare(
      "UPDATE highlights SET idx = v.value->>'into', start = start + (v.value->>'by') FROM json_each(?) v WHERE meeting_id = ? AND idx = v.value->>'idx'",
    ).bind(JSON.stringify(moved), id),
    dropTranslated(
      DB,
      id,
      moved.flatMap((x) => [x.idx, x.into]),
    ),
    DB.prepare(
      "DELETE FROM segments WHERE meeting_id = ? AND idx IN (SELECT value->>'idx' FROM json_each(?))",
    ).bind(id, JSON.stringify(moved)),
    DB.prepare(
      "UPDATE segments SET text = v.value->>'text', end = v.value->>'end' FROM json_each(?) v WHERE meeting_id = ? AND idx = v.value->>'idx'",
    ).bind(kept, id),
  ]);
}
