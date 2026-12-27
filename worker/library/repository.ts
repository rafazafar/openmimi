import { DEFAULT_KNOWLEDGE_AUTO } from "../../shared/accounts";
import type { Level } from "../../shared/library";
type Kind = "meeting" | "folder";
export async function insertFolder(
  db: D1Database,
  id: string,
  name: string,
  to: string | null,
  owner: string | null,
  hidden: boolean,
) {
  const insert = db
    .prepare(
      "INSERT INTO folders (id, name, parent_id, created_at, updated_at, owner_id, everyone) VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6)",
    )
    .bind(id, name, to, Date.now(), owner, hidden ? 0 : 2);
  if (to !== null) {
    await insert.run();
    return;
  }
  // The scheduler must see new projects before anyone opens Knowledge.
  await db.batch([
    insert,
    db
      .prepare(
        "INSERT INTO knowledge(project, auto) VALUES (?, COALESCE((SELECT value = 'true' FROM workspace WHERE key = 'knowledgeAuto'), ?))",
      )
      .bind(id, Number(DEFAULT_KNOWLEDGE_AUTO)),
  ]);
}
export async function updateFolder(
  db: D1Database,
  id: string,
  name: string | null,
  to: string | null | undefined,
) {
  // Checked again inside the write, so two moves at the same moment cannot put two folders inside each other.
  const safe =
    "?4 NOT IN (WITH RECURSIVE up (id) AS (SELECT ?3 UNION SELECT f.parent_id FROM folders f JOIN up ON f.id = up.id) SELECT id FROM up WHERE id IS NOT NULL)";
  const result = await db
    .prepare(
      `UPDATE folders SET name = COALESCE(?1, name), parent_id = iif(?2, ?3, parent_id), updated_at = ?5 WHERE id = ?4 AND (NOT ?2 OR ${safe})`,
    )
    .bind(name, Number(to !== undefined), to ?? null, id, Date.now())
    .run();
  // Inside another project it is a folder, and those are not described.
  if (result.meta.changes && to)
    await db
      .prepare(
        "DELETE FROM projects WHERE folder_id = ?1 AND EXISTS (SELECT 1 FROM folders WHERE id = ?1 AND parent_id IS NOT NULL)",
      )
      .bind(id)
      .run();

  return result;
}
/** Removes a project and the folders in it. The records are kept outside any project, and stay exactly as private as they were. */
export const removeProject = (db: D1Database, folders: string[]) => {
  // Every folder next to itself and each folder above it, because access comes from all of them.
  const up = `WITH RECURSIVE up (folder, above) AS (SELECT value, value FROM json_each(?1) UNION SELECT up.folder, f.parent_id FROM up JOIN folders f ON f.id = up.above WHERE f.parent_id IS NOT NULL)`,
    all = JSON.stringify(folders);
  return db.batch([
    db
      .prepare(
        `${up} INSERT INTO grants (user_id, meeting_id, level, created_at)
      SELECT g.user_id, m.id, max(g.level), ?2 FROM meetings m JOIN up ON up.folder = m.folder_id
      JOIN (SELECT folder_id, user_id, level FROM grants WHERE folder_id IS NOT NULL UNION ALL SELECT id, owner_id, 2 FROM folders WHERE owner_id IS NOT NULL) g ON g.folder_id = up.above
      WHERE m.owner_id IS NOT g.user_id GROUP BY m.id, g.user_id
      ON CONFLICT (meeting_id, user_id) WHERE meeting_id IS NOT NULL DO UPDATE SET level = max(level, excluded.level)`,
      )
      .bind(all, Date.now()),
    db
      .prepare(
        `${up} UPDATE meetings SET everyone = min(everyone, (SELECT min(f.everyone) FROM up JOIN folders f ON f.id = up.above WHERE up.folder = meetings.folder_id)), folder_id = NULL WHERE folder_id IN (SELECT value FROM json_each(?1))`,
      )
      .bind(all),
    db.prepare("DELETE FROM folders WHERE id IN (SELECT value FROM json_each(?1))").bind(all),
  ]);
};

export async function removeFolder(DB: D1Database, id: string) {
  const up = "(SELECT parent_id FROM folders WHERE id = ?1)";
  const keep = (
    table: "folders" | "meetings",
    inside: "parent_id" | "folder_id",
    key: "folder_id" | "meeting_id",
  ) => [
    DB.prepare(
      `INSERT INTO grants (user_id, ${key}, level, created_at)
      SELECT g.user_id, x.id, g.level, ?2 FROM ${table} x JOIN (SELECT user_id, level FROM grants WHERE folder_id = ?1 UNION ALL SELECT owner_id, 2 FROM folders WHERE id = ?1 AND owner_id IS NOT NULL) g
      WHERE x.${inside} = ?1 AND x.owner_id IS NOT g.user_id
      ON CONFLICT (${key}, user_id) WHERE ${key} IS NOT NULL DO UPDATE SET level = max(level, excluded.level)`,
    ).bind(id, Date.now()),
    DB.prepare(
      `UPDATE ${table} SET ${inside} = ${up}, everyone = min(everyone, (SELECT everyone FROM folders WHERE id = ?1)) WHERE ${inside} = ?1`,
    ).bind(id),
  ];
  await DB.batch([
    ...keep("meetings", "folder_id", "meeting_id"),
    ...keep("folders", "parent_id", "folder_id"),
    DB.prepare("DELETE FROM folders WHERE id = ?1").bind(id),
  ]);
}
export async function setStar(db: D1Database, kind: Kind, userId: string, id: string, on: boolean) {
  const key = `${kind}_id`;
  if (on) {
    await db
      .prepare(`INSERT INTO stars (user_id, ${key}, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`)
      .bind(userId, id, Date.now())
      .run();
  } else {
    await db.prepare(`DELETE FROM stars WHERE user_id = ? AND ${key} = ?`).bind(userId, id).run();
  }
}
export async function setEveryone(db: D1Database, kind: Kind, id: string, userId: string, everyone: Level) {
  const was = await db
    .prepare(`SELECT everyone FROM ${kind}s WHERE id = ?`)
    .bind(id)
    .first<number>("everyone");
  const result = await db
    .prepare(
      `UPDATE ${kind}s SET everyone = ?, owner_id = COALESCE(owner_id, ?) WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)`,
    )
    .bind(everyone, everyone < 2 ? userId : null, id, userId)
    .run();

  return { was, result };
}
export async function setGrant(DB: D1Database, kind: Kind, id: string, person: string, level: Level) {
  const key = `${kind}_id`;
  const had = await DB.prepare(`SELECT level FROM grants WHERE ${key} = ? AND user_id = ?`)
    .bind(id, person)
    .first<number>("level");
  if (level === 0)
    await DB.prepare(`DELETE FROM grants WHERE ${key} = ? AND user_id = ?`).bind(id, person).run();
  else {
    const result = await DB.prepare(
      `INSERT INTO grants (user_id, ${key}, level, created_at) SELECT id, ?2, ?3, ?4 FROM users WHERE id = ?1 AND email IS NOT NULL ON CONFLICT (${key}, user_id) WHERE ${key} IS NOT NULL DO UPDATE SET level = excluded.level`,
    )
      .bind(person, id, level, Date.now())
      .run();

    return { had, result };
  }
  return { had };
}
