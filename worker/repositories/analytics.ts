export function daily(db: D1Database, shift: number, since: number, mine: number, owner: string | null) {
  return db
    .prepare(
      "SELECT CAST((created_at + ?1) / 86400000 AS INTEGER) AS day, count(*) AS records, COALESCE(sum(duration), 0) AS seconds FROM meetings WHERE created_at >= ?2 AND status <> 'uploading' AND (NOT ?3 OR owner_id IS ?4) GROUP BY day ORDER BY day",
    )
    .bind(shift, since, mine, owner);
}
export function usage(db: D1Database, since: number, mine: number, owner: string | null) {
  return db
    .prepare(
      "SELECT kind, count(*) AS requests, sum(input_tokens + output_tokens) AS tokens FROM ai_usage WHERE created_at >= ?1 AND (NOT ?2 OR user_id IS ?3) GROUP BY kind",
    )
    .bind(since, mine, owner);
}
export function people(db: D1Database) {
  return db.prepare("SELECT count(*) AS n FROM users");
}
export function members(db: D1Database, owner: string | null, since: number, all: number) {
  return db
    .prepare(
      "SELECT id, created_at AS joined, (SELECT count(*) FROM meetings WHERE owner_id = users.id AND created_at >= ?2 AND status <> 'uploading') AS records, (SELECT COALESCE(sum(duration), 0) FROM meetings WHERE owner_id = users.id AND created_at >= ?2 AND status <> 'uploading') AS seconds FROM users WHERE id = ?1 OR (?3 AND email IS NOT NULL) ORDER BY seconds DESC, name COLLATE NOCASE",
    )
    .bind(owner, since, all);
}
