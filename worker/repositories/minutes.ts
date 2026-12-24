const USABLE = "(owner_id IS ? OR shared = 1)";
const COLS = "id, name, sections, owner_id AS ownerId, shared, created_at AS createdAt";
export function template(db: D1Database, id: string) {
  return db.prepare(`SELECT ${COLS} FROM templates WHERE id = ?`).bind(id);
}
export function usable(db: D1Database, id: string, owner: string | null) {
  return db.prepare(`SELECT 1 FROM templates WHERE id = ? AND ${USABLE}`).bind(id, owner);
}
export function list(db: D1Database, owner: string | null) {
  return db.prepare(`SELECT ${COLS} FROM templates WHERE ${USABLE} ORDER BY name COLLATE NOCASE`).bind(owner);
}
export function create(
  db: D1Database,
  id: string,
  name: string,
  sections: string,
  owner: string | null,
  shared: number,
  now: number,
) {
  return db
    .prepare("INSERT INTO templates VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, name, sections, owner, shared, now);
}
export function edit(
  db: D1Database,
  name: string,
  sections: string,
  shared: number,
  id: string,
  owner: string | null,
) {
  return db
    .prepare("UPDATE templates SET name = ?, sections = ?, shared = ? WHERE id = ? AND owner_id IS ?")
    .bind(name, sections, shared, id, owner);
}
export function remove(db: D1Database, id: string, owner: string | null) {
  return db.prepare("DELETE FROM templates WHERE id = ? AND owner_id IS ?").bind(id, owner);
}
