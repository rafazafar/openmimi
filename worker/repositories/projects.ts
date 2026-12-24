export function project(db: D1Database, id: string) {
  return db.prepare("SELECT brief, words, rev FROM projects WHERE folder_id = ?").bind(id);
}
export function folder(db: D1Database, meeting: string) {
  return db.prepare("SELECT folder_id FROM meetings WHERE id = ?").bind(meeting);
}
export function save(db: D1Database, id: string, brief: string, words: string, revision: number) {
  return db
    .prepare(
      `INSERT INTO projects (folder_id, brief, words, rev) SELECT id, ?2, ?3, ?4 + 1 FROM folders WHERE id = ?1 AND parent_id IS NULL AND ?4 = COALESCE((SELECT rev FROM projects WHERE folder_id = ?1), 0)
    ON CONFLICT DO UPDATE SET brief = excluded.brief, words = excluded.words, rev = excluded.rev`,
    )
    .bind(id, brief, words, revision);
}
export function touch(db: D1Database, now: number, id: string) {
  return db.prepare("UPDATE folders SET updated_at = ? WHERE id = ?").bind(now, id);
}
