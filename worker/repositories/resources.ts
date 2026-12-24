const records = "owner_id = ?1 AND status <> 'uploading' AND COALESCE(deleted_at, 0) >= 0";
export function usage(db: D1Database) {
  return db.prepare(`SELECT u.id, COALESCE(m.records, 0) AS records, COALESCE(m.trash, 0) AS trash, COALESCE(f.folders, 0) AS folders, COALESCE(m.bytes, 0) AS bytes
    FROM (SELECT id, name FROM users WHERE email IS NOT NULL UNION ALL SELECT NULL, NULL) u
    LEFT JOIN (SELECT owner_id, count(*) FILTER (WHERE deleted_at IS NULL) AS records, count(*) FILTER (WHERE deleted_at IS NOT NULL) AS trash, sum(size) AS bytes FROM meetings WHERE status <> 'uploading' GROUP BY owner_id) m ON m.owner_id IS u.id
    LEFT JOIN (SELECT owner_id, count(*) AS folders FROM folders GROUP BY owner_id) f ON f.owner_id IS u.id
    ORDER BY bytes DESC, u.name COLLATE NOCASE`);
}
export function accounts(db: D1Database, from: string, to: string) {
  return db.prepare("SELECT id FROM users WHERE id IN (?, ?) AND email IS NOT NULL").bind(from, to);
}
export function owned(db: D1Database, from: string) {
  return db
    .prepare(
      `SELECT (SELECT count(*) FROM meetings WHERE ${records}) AS records, (SELECT count(*) FROM folders WHERE owner_id = ?1) AS folders`,
    )
    .bind(from);
}
function clearGrants(db: D1Database, key: string, which: string, from: string, to: string) {
  return db.prepare(`DELETE FROM grants WHERE user_id IN (?1, ?2) AND ${key} IN (${which})`).bind(from, to);
}
function keepGrants(db: D1Database, key: string, which: string, from: string, now: number) {
  return db
    .prepare(`INSERT INTO grants (user_id, ${key}, level, created_at) SELECT ?1, id, 2, ?2 FROM (${which})`)
    .bind(from, now);
}
export function moveMeetings(db: D1Database, from: string, to: string, now: number) {
  return db
    .prepare(
      `UPDATE meetings SET owner_id = ?2, restored_at = ?3, deleted_at = iif(deleted_at IS NULL, NULL, ?3) WHERE ${records}`,
    )
    .bind(from, to, now);
}
export function moveFolders(db: D1Database, from: string, to: string) {
  return db.prepare("UPDATE folders SET owner_id = ?2 WHERE owner_id = ?1").bind(from, to);
}

export function transferGrants(DB: D1Database, from: string, to: string, keep: boolean, now: number) {
  // The new owner has everything through owning it. A grant left behind would outlast the next transfer.
  const grants = (key: "meeting_id" | "folder_id", which: string) => [
    clearGrants(DB, key, which, from, to),
    ...(keep ? [keepGrants(DB, key, which, from, now)] : []),
  ];
  return [
    ...grants("meeting_id", `SELECT id FROM meetings WHERE ${records}`),
    ...grants("folder_id", "SELECT id FROM folders WHERE owner_id = ?1"),
  ];
}
