export function list(db: D1Database) {
  return db.prepare(
    `SELECT p.id, p.name, p.updated_at AS updatedAt,
      (SELECT count(DISTINCT l.meeting_id) FROM speaker_links l JOIN meetings m ON m.id = l.meeting_id WHERE l.person_id = p.id AND m.deleted_at IS NULL) AS meetings
     FROM speaker_people p ORDER BY meetings DESC, p.name COLLATE NOCASE LIMIT 500`,
  );
}
export function findById(db: D1Database, id: string) {
  return db.prepare("SELECT id, name FROM speaker_people WHERE id = ?").bind(id);
}
export function findByName(db: D1Database, name: string) {
  return db.prepare("SELECT id, name FROM speaker_people WHERE lower(name) = lower(?)").bind(name);
}
export function insert(db: D1Database, id: string, name: string, now: number) {
  return db
    .prepare("INSERT INTO speaker_people (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .bind(id, name, now, now);
}
export async function rename(db: D1Database, id: string, name: string, now: number) {
  const results = await db.batch([
    db.prepare("UPDATE speaker_people SET name = ?, updated_at = ? WHERE id = ?").bind(name, now, id),
    db
      .prepare(
        "UPDATE speakers SET name = ?1 WHERE EXISTS (SELECT 1 FROM speaker_links l WHERE l.meeting_id = speakers.meeting_id AND l.speaker = speakers.id AND l.person_id = ?2)",
      )
      .bind(name, id),
  ]);
  return results[0]!;
}
export function remove(db: D1Database, id: string) {
  return db.prepare("DELETE FROM speaker_people WHERE id = ?").bind(id);
}
export function linkSpeaker(db: D1Database, meetingId: string, speaker: string, personId: string) {
  return db
    .prepare(
      "INSERT INTO speaker_links (meeting_id, speaker, person_id) VALUES (?1, ?2, ?3) ON CONFLICT (meeting_id, speaker) DO UPDATE SET person_id = excluded.person_id",
    )
    .bind(meetingId, speaker, personId);
}
