export function link(db: D1Database, id: string) {
  return db
    .prepare(
      "SELECT token, transcript, notes, media, expires_at AS expiresAt, password IS NOT NULL AS locked FROM public_links WHERE meeting_id = ?",
    )
    .bind(id);
}
export function available(db: D1Database, id: string) {
  return db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM segments WHERE meeting_id=m.id) AS transcript, summary IS NOT NULL AS notes, size > 0 AS media
    FROM meetings m JOIN recorder_items r ON r.meeting_id=m.id WHERE m.id=?`,
    )
    .bind(id);
}
export function save(
  db: D1Database,
  token: string,
  id: string,
  transcript: number | null,
  notes: number | null,
  media: number | null,
  expires: number | null,
  password: string | null,
  user: string | null,
  now: number,
  changeExpiry: number,
  changePassword: number,
) {
  return db
    .prepare(
      `INSERT INTO public_links (token, meeting_id, transcript, notes, media, expires_at, password, created_by, created_at) SELECT ?1, ?2, COALESCE(?3, 1), COALESCE(?4, 1), COALESCE(?5, 1), ?6, ?7, ?8, ?9 WHERE COALESCE(?3, 1) + COALESCE(?4, 1) > 0
    ON CONFLICT (meeting_id) DO UPDATE SET transcript = COALESCE(?3, transcript), notes = COALESCE(?4, notes), media = COALESCE(?5, media), expires_at = iif(?10, ?6, expires_at), password = iif(?11, ?7, password) WHERE COALESCE(?3, transcript) + COALESCE(?4, notes) > 0`,
    )
    .bind(token, id, transcript, notes, media, expires, password, user, now, changeExpiry, changePassword);
}
export function remove(db: D1Database, id: string) {
  return db.prepare("DELETE FROM public_links WHERE meeting_id = ?").bind(id);
}
export function resolve(db: D1Database, token: string, now: number) {
  return db
    .prepare(
      `SELECT m.id, (SELECT timed FROM recorder_items WHERE meeting_id=m.id) AS timed, COALESCE(m.title, m.summary->>'title', m.filename) AS name, m.summary, m.created_at AS createdAt, m.duration, m.content_type AS contentType, m.size, m.source_url AS link, p.transcript, p.notes, p.media, p.password
    FROM public_links p JOIN meetings m ON m.id = p.meeting_id WHERE p.token = ? AND (p.expires_at IS NULL OR p.expires_at > ?) AND m.deleted_at IS NULL AND m.status IN ('ready', 'summarizing')`,
    )
    .bind(token, now);
}
export function active(db: D1Database, id: string, run: string) {
  return db
    .prepare("SELECT 1 FROM meetings WHERE id = ? AND run_id = ? AND status = 'transcribing'")
    .bind(id, run);
}
