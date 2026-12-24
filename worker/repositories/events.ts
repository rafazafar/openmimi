const insert = "INSERT INTO events (at, user_id, action, kind, target_id, detail)";
export function deduplicate(db: D1Database, ...values: (string | number | null)[]) {
  return db
    .prepare(
      `${insert} SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE NOT EXISTS (SELECT 1 FROM events WHERE target_id = ?5 AND action = ?3 AND at > ?7 AND user_id IS ?2 AND detail = ?6)`,
    )
    .bind(...values);
}
export function append(db: D1Database, ...values: (string | number | null)[]) {
  return db.prepare(`${insert} VALUES (?, ?, ?, ?, ?, ?)`).bind(...values);
}
export function record(db: D1Database, now: number, details: string) {
  return db
    .prepare(
      "INSERT INTO events (at, action, kind, target_id, detail) SELECT ?1, 'trash', 'meeting', value, '{}' FROM json_each(?2)",
    )
    .bind(now, details);
}
export function expire(db: D1Database, before: number) {
  return db.prepare("DELETE FROM events WHERE at < ?").bind(before);
}
export function list(
  db: D1Database,
  before: number | null,
  user: string | null,
  groups: string | null,
  limit: number,
) {
  return db
    .prepare(
      `SELECT id, at, user_id AS userId, action, kind, target_id AS target, detail FROM events
    WHERE id < ?1 AND (?2 IS NULL OR user_id = ?2) AND (?3 IS NULL OR action IN (SELECT value FROM json_each(?3))) ORDER BY id DESC LIMIT ?4`,
    )
    .bind(before, user, groups, limit);
}
