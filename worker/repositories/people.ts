export function directory(db: D1Database) {
  return db.prepare(
    "SELECT id, name, email, picture FROM users WHERE email IS NOT NULL ORDER BY name COLLATE NOCASE",
  );
}
export function members(db: D1Database) {
  return db.prepare(`SELECT id, name, email, picture, role, created_at AS joined, (SELECT count(*) FROM meetings WHERE owner_id = users.id AND deleted_at IS NULL AND status <> 'uploading') AS records
      FROM users WHERE email IS NOT NULL ORDER BY name COLLATE NOCASE`);
}
export function email(db: D1Database, id: string) {
  return db.prepare("SELECT email FROM users WHERE id = ?").bind(id);
}
export function setRole(db: D1Database, role: string, id: string) {
  return db.prepare("UPDATE users SET role = ? WHERE id = ? AND email IS NOT NULL").bind(role, id);
}
export function profile(db: D1Database, name: string | null, settings: string, id: string) {
  return db
    .prepare("UPDATE users SET name = COALESCE(?, name), settings = json_patch(settings, ?) WHERE id = ?")
    .bind(name, settings, id);
}
export function picture(db: D1Database, now: number, id: string) {
  return db.prepare("UPDATE users SET picture = ? WHERE id = ?").bind(now, id);
}
export function clearPicture(db: D1Database, id: string) {
  return db.prepare("UPDATE users SET picture = NULL WHERE id = ?").bind(id);
}
