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
