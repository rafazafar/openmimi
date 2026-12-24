const ITEM =
  "id, title, updated_at AS updatedAt, (SELECT folder_id FROM chat_projects WHERE chat_id = chats.id) AS folderId";
export function summary(db: D1Database, meeting: string) {
  return db.prepare("SELECT summary FROM meetings WHERE id = ?").bind(meeting);
}
export function search(db: D1Database, meetings: string, words: string) {
  return db
    .prepare(
      `SELECT s.meeting_id AS id, s.speaker, s.start, s.text, (SELECT name FROM speakers p WHERE p.meeting_id = s.meeting_id AND p.id = s.speaker) AS name FROM segments s JOIN json_each(?1) m ON m.value = s.meeting_id JOIN meetings o ON o.id = s.meeting_id
       WHERE EXISTS (SELECT 1 FROM json_each(?2) w WHERE instr(lower(s.text), w.value)) ORDER BY o.created_at DESC, s.idx LIMIT 120`,
    )
    .bind(meetings, words);
}
export function owned(db: D1Database, id: string, user: string) {
  return db
    .prepare(`SELECT ${ITEM}, meeting_id AS meetingId FROM chats WHERE id = ? AND user_id = ?`)
    .bind(id, user);
}
export function messages(db: D1Database, id: string) {
  return db.prepare("SELECT role, content, sources FROM messages WHERE chat_id = ? ORDER BY id").bind(id);
}
export function list(db: D1Database, user: string, meeting: string | null) {
  return db
    .prepare(
      `SELECT ${ITEM} FROM chats WHERE user_id = ? AND meeting_id IS ? ORDER BY updated_at DESC LIMIT 200`,
    )
    .bind(user, meeting);
}
export function remove(db: D1Database, id: string, user: string) {
  return db.prepare("DELETE FROM chats WHERE id = ? AND user_id = ?").bind(id, user);
}
export function touch(db: D1Database, now: number, id: string) {
  return db.prepare("UPDATE chats SET updated_at = ? WHERE id = ?").bind(now, id);
}
export function create(
  db: D1Database,
  id: string,
  user: string,
  meeting: string | null,
  title: string,
  now: number,
) {
  return db.prepare("INSERT INTO chats VALUES (?, ?, ?, ?, ?)").bind(id, user, meeting, title, now);
}
export function link(db: D1Database, id: string, folder: string) {
  return db.prepare("INSERT INTO chat_projects VALUES (?, ?)").bind(id, folder);
}
export function question(db: D1Database, id: string, question: string) {
  return db.prepare("INSERT INTO messages (chat_id, role, content) VALUES (?, 'user', ?)").bind(id, question);
}
export function reply(db: D1Database, id: string, reply: string, sources: string) {
  return db
    .prepare(
      "INSERT INTO messages (chat_id, role, content, sources) SELECT ?1, 'assistant', ?2, ?3 WHERE EXISTS (SELECT 1 FROM chats WHERE id = ?1)",
    )
    .bind(id, reply, sources);
}
