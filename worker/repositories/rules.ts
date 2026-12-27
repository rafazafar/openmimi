import type { Sweep } from "../../shared/rules";
/** Which records a deletion rule takes. A folder that is gone matches nothing, rather than everything. */
function due(s: Sweep, owner: string | null): [string, ...(string | number | null)[]] {
  const before = Date.now() - s.days * 86400000;
  if (s.what === "trash") return ["m.owner_id IS ?1 AND m.deleted_at < ?2", owner, before];
  return [
    `m.owner_id IS ?1 AND m.deleted_at IS NULL AND m.status IN ('ready', 'failed') AND max(m.created_at, COALESCE(m.restored_at, 0)) < ?2 AND NOT EXISTS (SELECT 1 FROM stars WHERE meeting_id = m.id)
    AND (?3 IS NULL OR m.folder_id IN (WITH RECURSIVE inside (id) AS (SELECT ?3 UNION SELECT f.id FROM folders f JOIN inside ON f.parent_id = inside.id) SELECT id FROM inside))`,
    owner,
    before,
    s.folder,
  ];
}
const mine = (n: number) => `(owner_id IS ?${n} OR owner_id IS NULL)`;
const COLS = "id, name, enabled, body, created_at AS createdAt";
export function list(db: D1Database, owner: string | null) {
  return db.prepare(`SELECT ${COLS} FROM rules WHERE ${mine(1)} ORDER BY created_at DESC`).bind(owner);
}
export function insert(
  db: D1Database,
  id: string,
  owner: string | null,
  name: string,
  body: string,
  now: number,
  limit: number,
  enabled: number,
) {
  return db
    .prepare(
      "INSERT INTO rules SELECT ?1, ?3, ?7, ?4, ?2, ?5 WHERE (SELECT count(*) FROM rules WHERE owner_id IS ?2) < ?6",
    )
    .bind(id, owner, name, body, now, limit, enabled);
}
export function edit(
  db: D1Database,
  id: string,
  owner: string | null,
  name: string | null,
  body: string | null,
  enabled: number | null,
) {
  return db
    .prepare(
      `UPDATE rules SET name = COALESCE(?3, name), body = COALESCE(?4, body), enabled = COALESCE(?5, enabled) WHERE id = ?1 AND ${mine(2)}`,
    )
    .bind(id, owner, name, body, enabled);
}
export function remove(db: D1Database, id: string, owner: string | null) {
  return db.prepare(`DELETE FROM rules WHERE id = ?1 AND ${mine(2)}`).bind(id, owner);
}
export function owner(db: D1Database, id: string, owner: string | null) {
  return db.prepare(`SELECT owner_id AS owner FROM rules WHERE id = ?1 AND ${mine(2)}`).bind(id, owner);
}
export function countDue(db: D1Database, s: Sweep, owner: string | null) {
  const [where, ...values] = due(s, owner);
  return db.prepare(`SELECT count(*) AS n FROM meetings m WHERE ${where}`).bind(...values);
}
export function watching(db: D1Database, folder: string) {
  return db
    .prepare(
      "SELECT body, owner_id AS owner FROM rules WHERE enabled AND body->>'kind' = 'flow' AND body->>'inside' = ? ORDER BY created_at",
    )
    .bind(folder);
}
export function currentRun(db: D1Database, id: string, run: string) {
  return db
    .prepare(
      "SELECT filename, content_type AS contentType, language, owner_id AS owner, folder_id AS folder FROM meetings WHERE id = ? AND run_id = ? AND automated = 0",
    )
    .bind(id, run);
}
export function meetingForWebhook(db: D1Database, id: string, run: string) {
  return db
    .prepare(
      "SELECT id, COALESCE(title, summary->>'title', filename) AS name, filename, content_type AS contentType, language, owner_id AS owner, folder_id AS folder, created_at AS createdAt, summary FROM meetings WHERE id = ? AND run_id = ? AND deleted_at IS NULL",
    )
    .bind(id, run);
}
export function enabled(db: D1Database, owner: string | null) {
  return db
    .prepare(
      "SELECT body FROM rules WHERE enabled AND owner_id IS ? AND body->>'kind' = 'flow' AND body->>'inside' IS NULL ORDER BY created_at",
    )
    .bind(owner);
}
export function move(db: D1Database, folder: string | null, id: string, run: string) {
  return db
    .prepare(
      "UPDATE meetings SET folder_id = COALESCE(folder_id, (SELECT id FROM folders WHERE id = ?)) WHERE id = ? AND run_id = ?",
    )
    .bind(folder, id, run);
}
export function applyTemplate(
  db: D1Database,
  template: string | null,
  language: string | null,
  id: string,
  run: string,
) {
  return db
    .prepare(
      "UPDATE meetings SET template = COALESCE(template, ?), minutes_language = COALESCE(?, minutes_language), automated = 1 WHERE id = ? AND run_id = ?",
    )
    .bind(template, language, id, run);
}
export function facts(db: D1Database, id: string) {
  return db
    .prepare(
      "SELECT filename, content_type AS contentType, language, owner_id AS owner, folder_id AS folder, status, template, minutes_language AS minutesLanguage, summary_versions AS versions, summary IS NOT NULL AS written, summary_edited AS edited FROM meetings WHERE id = ? AND deleted_at IS NULL AND status IN ('ready', 'summarizing') AND folder_id IS NOT NULL",
    )
    .bind(id);
}
export function sweeps(db: D1Database) {
  return db.prepare(
    "SELECT id, body, owner_id AS owner FROM rules WHERE enabled AND body->>'kind' = 'sweep'",
  );
}
export function trashDue(db: D1Database, s: Sweep, owner: string | null) {
  const [where, ...values] = due(s, owner);
  return db
    .prepare(`UPDATE meetings AS m SET deleted_at = ${Date.now()} WHERE ${where} RETURNING id`)
    .bind(...values);
}
export function expired(db: D1Database, s: Sweep, owner: string | null, left: number) {
  const [where, ...values] = due(s, owner);
  return db
    .prepare(`SELECT m.id FROM meetings m WHERE ${where} ORDER BY m.deleted_at LIMIT ${left}`)
    .bind(...values);
}
