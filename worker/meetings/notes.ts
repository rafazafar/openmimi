import type { Attachment, Bookmark, Comment, Highlight, Notes } from "../../shared/notes";

export async function getNotes(db: D1Database, id: string): Promise<Notes> {
  const all = async <T>(cols: string, table: string, order: string) =>
    (
      await db
        .prepare(
          `SELECT id, user_id AS userId, created_at AS createdAt, ${cols} FROM ${table} WHERE meeting_id = ? ORDER BY ${order}`,
        )
        .bind(id)
        .all<T>()
    ).results;
  const [bookmarks, highlights, comments, attachments] = await Promise.all([
    all<Bookmark>("kind, at, note", "bookmarks", "at"),
    all<Highlight>("idx, at, start, quote, color", "highlights", "idx, start"),
    all<Omit<Comment, "edited"> & { edited: number }>(
      "parent_id AS parentId, at, quote, text, edited",
      "comments",
      "created_at",
    ),
    all<Attachment>("name, type, size", "attachments", "created_at"),
  ]);
  return {
    bookmarks,
    highlights,
    comments: comments.map((c) => ({ ...c, edited: Boolean(c.edited) })),
    attachments,
  };
}
