export function connect(
  db: D1Database,
  user: string,
  provider: string,
  email: string | null,
  token: string,
  now: number,
) {
  return db
    .prepare(
      "INSERT INTO calendars (user_id, provider, email, token, connected_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, provider) DO UPDATE SET email = excluded.email, token = excluded.token, connected_at = excluded.connected_at, chosen = CASE WHEN email = excluded.email THEN chosen END",
    )
    .bind(user, provider, email, token, now);
}
export function refresh(db: D1Database, token: string, user: string, provider: string, previous: string) {
  return db
    .prepare("UPDATE calendars SET token = ? WHERE user_id = ? AND provider = ? AND token = ?")
    .bind(token, user, provider, previous);
}
export function connection(db: D1Database, user: string, provider: string) {
  return db
    .prepare("SELECT provider, email, token, chosen FROM calendars WHERE user_id = ? AND provider = ?")
    .bind(user, provider);
}
export function selectCalendars(db: D1Database, choices: string, user: string, provider: string) {
  return db
    .prepare("UPDATE calendars SET chosen = ? WHERE user_id = ? AND provider = ?")
    .bind(choices, user, provider);
}
export function disconnect(db: D1Database, user: string, provider: string) {
  return db
    .prepare("DELETE FROM calendars WHERE user_id = ? AND provider = ? RETURNING token")
    .bind(user, provider);
}
export function list(db: D1Database, user: string) {
  return db
    .prepare("SELECT provider, email, token, chosen FROM calendars WHERE user_id = ? ORDER BY provider")
    .bind(user);
}
export function linkedMeetings(db: D1Database, user: string, events: string) {
  return db
    .prepare(
      "SELECT id, event_id AS event FROM meetings WHERE owner_id = ? AND event_id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL AND status <> 'uploading' ORDER BY created_at",
    )
    .bind(user, events);
}
export function listRules(db: D1Database, user: string) {
  return db
    .prepare(
      "SELECT id, pattern, folder_id AS folderId, template, mode, created_at AS createdAt FROM calendar_rules WHERE user_id = ? ORDER BY created_at",
    )
    .bind(user);
}
export function insertRule(
  db: D1Database,
  id: string,
  user: string,
  pattern: string,
  folderId: string | null,
  template: string | null,
  mode: string,
  now: number,
  limit: number,
) {
  return db
    .prepare(
      "INSERT INTO calendar_rules SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE (SELECT count(*) FROM calendar_rules WHERE user_id = ?2) < ?8",
    )
    .bind(id, user, pattern, folderId, template, mode, now, limit);
}
export function editRule(
  db: D1Database,
  id: string,
  user: string,
  pattern: string | null,
  folderId: string | null | undefined,
  template: string | null | undefined,
  mode: string | null,
) {
  return db
    .prepare(
      "UPDATE calendar_rules SET pattern = COALESCE(?3, pattern), folder_id = iif(?4, ?5, folder_id), template = iif(?6, ?7, template), mode = COALESCE(?8, mode) WHERE id = ?1 AND user_id = ?2",
    )
    .bind(
      id,
      user,
      pattern,
      Number(folderId !== undefined),
      folderId ?? null,
      Number(template !== undefined),
      template ?? null,
      mode,
    );
}
export function removeRule(db: D1Database, id: string, user: string) {
  return db.prepare("DELETE FROM calendar_rules WHERE id = ? AND user_id = ?").bind(id, user);
}
export function listAutoJoin(db: D1Database, user: string, events: string) {
  return db
    .prepare(
      "SELECT event_id AS eventId, folder_id AS folderId, enabled FROM calendar_autojoin WHERE user_id = ? AND event_id IN (SELECT value FROM json_each(?))",
    )
    .bind(user, events);
}
export function setAutoJoin(
  db: D1Database,
  user: string,
  eventId: string,
  folderId: string | null,
  enabled: number,
  now: number,
) {
  return db
    .prepare(
      "INSERT INTO calendar_autojoin (user_id, event_id, folder_id, enabled, created_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (user_id, event_id) DO UPDATE SET folder_id = COALESCE(excluded.folder_id, calendar_autojoin.folder_id), enabled = excluded.enabled",
    )
    .bind(user, eventId, folderId, enabled, now);
}
export function usersWithAutoJoin(db: D1Database) {
  return db.prepare(
    `SELECT DISTINCT c.user_id AS id, u.email, u.name FROM calendars c JOIN users u ON u.id = c.user_id
     WHERE EXISTS (SELECT 1 FROM calendar_rules r WHERE r.user_id = c.user_id AND r.mode = 'bot')
        OR EXISTS (SELECT 1 FROM calendar_autojoin a WHERE a.user_id = c.user_id AND a.enabled = 1)`,
  );
}
