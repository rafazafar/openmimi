export function settings(db: D1Database) {
  return db.prepare("SELECT key, value FROM workspace");
}
export function save(db: D1Database, key: string, value: string) {
  return db
    .prepare("INSERT INTO workspace VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value")
    .bind(key, value);
}
