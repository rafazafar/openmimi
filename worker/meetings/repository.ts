import type { Insight } from "../../shared/insights";
export function touch(DB: D1Database, id: string) {
  return DB.prepare("UPDATE meetings SET updated_at = ? WHERE id = ?").bind(Date.now(), id).run();
}
export function uploadCompleted(DB: D1Database, id: string) {
  return DB.prepare("SELECT 1 FROM meetings WHERE id = ? AND status <> 'uploading'").bind(id).first();
}
export function alreadyImported(DB: D1Database, id: string) {
  return DB.prepare("SELECT 1 FROM meetings WHERE id = ? AND status = 'ready'").bind(id).first();
}
export function hasRecording(DB: D1Database, id: string) {
  return DB.prepare("SELECT 1 FROM meetings WHERE id = ? AND (size > 0 OR source_url IS NOT NULL)")
    .bind(id)
    .first();
}
export function needsTranscript(DB: D1Database, id: string) {
  return DB.prepare(
    "SELECT 1 FROM recorder_items WHERE meeting_id = ?1 AND NOT EXISTS (SELECT 1 FROM segments WHERE meeting_id = ?1)",
  )
    .bind(id)
    .first();
}
export function location(DB: D1Database, id: string) {
  return DB.prepare('SELECT owner_id AS ownerId, everyone, folder_id AS "from" FROM meetings WHERE id = ?')
    .bind(id)
    .first<{ ownerId: string | null; everyone: number; from: string | null }>();
}
export function updateMeeting(
  DB: D1Database,
  id: string,
  title: string | null,
  to: string | null | undefined,
) {
  return DB.prepare(
    "UPDATE meetings SET title = COALESCE(?1, title), folder_id = iif(?2, ?3, folder_id) WHERE id = ?4",
  )
    .bind(title, Number(to !== undefined), to ?? null, id)
    .run();
}
export function saveInsights(DB: D1Database, id: string, insights: Insight[]) {
  return DB.prepare("UPDATE meetings SET insights = ? WHERE id = ?").bind(JSON.stringify(insights), id).run();
}
export async function updateSpeaker(
  DB: D1Database,
  id: string,
  speaker: string,
  name: string,
  personId?: string | null,
) {
  const result = await DB.prepare(
    "INSERT INTO speakers SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM segments WHERE meeting_id = ?1 AND speaker = ?2) ON CONFLICT DO UPDATE SET name = excluded.name",
  )
    .bind(id, speaker, name)
    .run();
  if (!result.meta.changes) return result;
  let targetId: string | null = null;
  if (personId) {
    const found = await DB.prepare("SELECT id FROM speaker_people WHERE id = ?")
      .bind(personId)
      .first<{ id: string }>();
    if (found) targetId = found.id;
  }
  if (!targetId) {
    const byName = await DB.prepare("SELECT id FROM speaker_people WHERE lower(name) = lower(?)")
      .bind(name)
      .first<{ id: string }>();
    if (byName) targetId = byName.id;
    else {
      targetId = crypto.randomUUID();
      const now = Date.now();
      await DB.prepare(
        "INSERT OR IGNORE INTO speaker_people (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
      )
        .bind(targetId, name, now, now)
        .run();
      const saved = await DB.prepare("SELECT id FROM speaker_people WHERE lower(name) = lower(?)")
        .bind(name)
        .first<{ id: string }>();
      targetId = saved?.id ?? null;
    }
  }
  if (targetId)
    await DB.prepare(
      "INSERT INTO speaker_links (meeting_id, speaker, person_id) VALUES (?1, ?2, ?3) ON CONFLICT (meeting_id, speaker) DO UPDATE SET person_id = excluded.person_id",
    )
      .bind(id, speaker, targetId)
      .run();
  return result;
}
export function previousText(DB: D1Database, id: string, idx: number) {
  return DB.prepare("SELECT text FROM segments WHERE meeting_id = ? AND idx = ?")
    .bind(id, idx)
    .first<string>("text");
}
export function updateSegment(
  DB: D1Database,
  id: string,
  idx: number,
  words: string | null,
  speaker: string | null,
) {
  return DB.prepare(
    "UPDATE segments SET text = COALESCE(?, text), speaker = COALESCE(?, speaker) WHERE meeting_id = ? AND idx = ?",
  )
    .bind(words, speaker, id, idx)
    .run();
}
export function trash(DB: D1Database, id: string) {
  return DB.prepare("UPDATE meetings SET deleted_at = ? WHERE id = ? AND status <> 'uploading'")
    .bind(Date.now(), id)
    .run();
}
export function noStoredAudio(DB: D1Database, id: string) {
  return DB.prepare(
    "SELECT 1 FROM meetings WHERE id=? AND (content_type='text/plain' OR (status='uploading' AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id=meetings.id)))",
  )
    .bind(id)
    .first();
}

export function activeBot(db: D1Database, id: string) {
  return db.prepare("SELECT 1 FROM jobs WHERE meeting=? AND state IN ('running','waiting')").bind(id).first();
}
