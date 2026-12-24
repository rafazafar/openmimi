import { type Context, Hono } from "hono";
import { folderHeight, folderPath, isLevel, MAX_FOLDER_DEPTH, type Status, VIEWS, type View, isWorking } from "../shared/types";
import { folderAndInside, folderLevel, listMeetings, oneMeeting, reach, type Reach, sharing, visibleFolders } from "./access";
import { ownerOf } from "./auth";
import { audioKey, getUsage } from "./db";
import { log } from "./events";
import { type App, bad, changedOne, json, text } from "./http";
import { later, mailShared } from "./mail";

type C = Context<App>;
const mine = (c: C) => reach(c.env.DB, c.var.user);
/** Reads where something should go: null is outside any project, undefined leaves it alone. */
export const parent = (v: unknown) => (v === undefined || v === null ? v : text(v, "Folder", 80));

export function needFolder(r: Reach, id: string, level: 1 | 2) {
  const has = folderLevel(r, id);
  if (!has) throw bad("That project or folder no longer exists.", 404);
  if (has < level) throw bad("You can view this project or folder but not change it.", 403);
}
function checkPlace(r: Reach, to: string | null, moving?: string) {
  if (to === null) return;
  needFolder(r, to, 2);
  const all = [...r.rows.values()], path = folderPath(all, to);
  if (moving && path.some((f) => f.id === moving)) throw bad("A folder cannot be moved into itself.");
  if (path.length + (moving ? folderHeight(all, moving) : 1) > MAX_FOLDER_DEPTH) throw bad(`Folders can go ${MAX_FOLDER_DEPTH} levels deep.`);
}

/** Moving something can open it to the whole workspace. Only its owner may do that, or for something without one, whoever owns a folder it was in. */
export function checkOpening(r: Reach, it: { ownerId: string | null; everyone: number; from: string | null }, to: string | null) {
  const all = [...r.rows.values()], at = (folder: string | null) => Math.min(it.everyone, folder === null ? 2 : (r.places.get(folder)?.everyone ?? 0));
  if (at(to) > at(it.from) && it.ownerId !== r.user.id && !(it.ownerId === null && folderPath(all, it.from).some((f) => f.ownerId === r.user.id))) throw bad("Only the owner can move this to a place where more people can open it.", 403);
}

type Item = { kind: "folder" | "meeting"; id: string; folderId: string | null; ownerId: string | null; level: number };
/** A folder or record someone wants to share or star. */
async function item(c: C, r: Reach): Promise<Item> {
  const kind = c.req.path.startsWith("/api/folders/") ? "folder" : "meeting", id = c.req.param("id")!;
  if (kind === "folder") { needFolder(r, id, 1); const f = r.rows.get(id)!; return { kind, id, folderId: f.parentId, ownerId: f.ownerId, level: folderLevel(r, id) }; }
  const m = await oneMeeting<{ realFolder: string | null }>(c.env.DB, r, id, ", m.folder_id AS realFolder");
  if (!m || m.deletedAt) throw bad("This meeting does not exist.", 404);
  return { kind, id, folderId: m.realFolder, ownerId: m.ownerId, level: m.level };
}
async function shareable(c: C) {
  if (!c.var.user.personal) throw bad("Sharing needs personal accounts, which come with Cloudflare Access.", 403);
  const r = await mine(c), it = await item(c, r);
  return { r, it };
}

export const library = new Hono<App>();
library.get("/usage", async (c) => c.json(await getUsage(c.env.DB)));

library.get("/folders", async (c) => c.json(await visibleFolders(c.env.DB, await mine(c))));
/** Without a parent it makes a project. */
library.post("/folders", async (c) => {
  const b = await json(c), name = text(b.name, "Name", 100), to = parent(b.parentId) ?? null, id = crypto.randomUUID(), hidden = b.private === true && c.var.user.personal;
  checkPlace(await mine(c), to);
  await c.env.DB.prepare("INSERT INTO folders (id, name, parent_id, created_at, updated_at, owner_id, everyone) VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6)").bind(id, name, to, Date.now(), ownerOf(c.var.user), hidden ? 0 : 2).run();
  return c.json({ id }, 201);
});
library.patch("/folders/:id", async (c) => {
  const b = await json(c), id = c.req.param("id"), name = b.name === undefined ? null : text(b.name, "Name", 100), to = parent(b.parentId), r = await mine(c);
  needFolder(r, id, 2);
  if (to === null && r.rows.get(id)!.parentId !== null) throw bad("A folder stays inside a project. Move it to a project or to another folder.");
  if (to !== undefined) { const f = r.rows.get(id)!; checkPlace(r, to, id); checkOpening(r, { ownerId: f.ownerId, everyone: f.everyone, from: f.parentId }, to); }
  // Checked again inside the write, so two moves at the same moment cannot put two folders inside each other.
  const safe = "?4 NOT IN (WITH RECURSIVE up (id) AS (SELECT ?3 UNION SELECT f.parent_id FROM folders f JOIN up ON f.id = up.id) SELECT id FROM up WHERE id IS NOT NULL)";
  changedOne(await c.env.DB.prepare(`UPDATE folders SET name = COALESCE(?1, name), parent_id = iif(?2, ?3, parent_id), updated_at = ?5 WHERE id = ?4 AND (NOT ?2 OR ${safe})`).bind(name, Number(to !== undefined), to ?? null, id, Date.now()).run());
  // Inside another project it is a folder, and those are not described.
  if (to) await c.env.DB.prepare("DELETE FROM projects WHERE folder_id = ?1 AND EXISTS (SELECT 1 FROM folders WHERE id = ?1 AND parent_id IS NOT NULL)").bind(id).run();
  return c.body(null, 204);
});
/** Removes a project and the folders in it. The records are kept outside any project, and stay exactly as private as they were. */
const removeProject = (db: D1Database, folders: string[]) => {
  // Every folder next to itself and each folder above it, because access comes from all of them.
  const up = `WITH RECURSIVE up (folder, above) AS (SELECT value, value FROM json_each(?1) UNION SELECT up.folder, f.parent_id FROM up JOIN folders f ON f.id = up.above WHERE f.parent_id IS NOT NULL)`, all = JSON.stringify(folders);
  return db.batch([
    db.prepare(`${up} INSERT INTO grants (user_id, meeting_id, level, created_at)
      SELECT g.user_id, m.id, max(g.level), ?2 FROM meetings m JOIN up ON up.folder = m.folder_id
      JOIN (SELECT folder_id, user_id, level FROM grants WHERE folder_id IS NOT NULL UNION ALL SELECT id, owner_id, 2 FROM folders WHERE owner_id IS NOT NULL) g ON g.folder_id = up.above
      WHERE m.owner_id IS NOT g.user_id GROUP BY m.id, g.user_id
      ON CONFLICT (meeting_id, user_id) WHERE meeting_id IS NOT NULL DO UPDATE SET level = max(level, excluded.level)`).bind(all, Date.now()),
    db.prepare(`${up} UPDATE meetings SET everyone = min(everyone, (SELECT min(f.everyone) FROM up JOIN folders f ON f.id = up.above WHERE up.folder = meetings.folder_id)), folder_id = NULL WHERE folder_id IN (SELECT value FROM json_each(?1))`).bind(all),
    db.prepare("DELETE FROM folders WHERE id IN (SELECT value FROM json_each(?1))").bind(all),
  ]);
};
/** Removes only the folder. What was in it moves up one level and stays exactly as private as it was. */
library.delete("/folders/:id", async (c) => {
  const id = c.req.param("id"), up = "(SELECT parent_id FROM folders WHERE id = ?1)", { DB } = c.env, r = await mine(c);
  needFolder(r, id, 2);
  const was = r.rows.get(id)!, name = r.places.get(id)!.everyone > 0 ? was.name : null;
  if (was.parentId === null) {
    const all = folderAndInside(r, id);
    // Somebody may keep a private folder in an open project. It is not for others to remove, or even to hear about by name.
    if (all.some((f) => folderLevel(r, f) < 2)) throw bad("This project has folders in it that you cannot change, so you cannot delete it.", 403);
    await removeProject(DB, all);
    await log(DB, c.var.user, { action: "delete", name, project: true }, { kind: "folder", id });
    return c.body(null, 204);
  }
  const keep = (table: "folders" | "meetings", inside: "parent_id" | "folder_id", key: "folder_id" | "meeting_id") => [
    DB.prepare(`INSERT INTO grants (user_id, ${key}, level, created_at)
      SELECT g.user_id, x.id, g.level, ?2 FROM ${table} x JOIN (SELECT user_id, level FROM grants WHERE folder_id = ?1 UNION ALL SELECT owner_id, 2 FROM folders WHERE id = ?1 AND owner_id IS NOT NULL) g
      WHERE x.${inside} = ?1 AND x.owner_id IS NOT g.user_id
      ON CONFLICT (${key}, user_id) WHERE ${key} IS NOT NULL DO UPDATE SET level = max(level, excluded.level)`).bind(id, Date.now()),
    DB.prepare(`UPDATE ${table} SET ${inside} = ${up}, everyone = min(everyone, (SELECT everyone FROM folders WHERE id = ?1)) WHERE ${inside} = ?1`).bind(id),
  ];
  await DB.batch([...keep("meetings", "folder_id", "meeting_id"), ...keep("folders", "parent_id", "folder_id"), DB.prepare("DELETE FROM folders WHERE id = ?1").bind(id)]);
  await log(DB, c.var.user, { action: "delete", name }, { kind: "folder", id });
  return c.body(null, 204);
});

library.get("/meetings", async (c) => {
  const r = await mine(c), q = (c.req.query("q") ?? "").trim().slice(0, 200), folder = c.req.query("folder"), view = c.req.query("view") ?? "recent";
  if (q) return c.json(await listMeetings(c.env.DB, r, { find: q }));
  if (folder !== undefined && folder !== "none") needFolder(r, folder, 1);
  if (folder !== undefined) return c.json(await listMeetings(c.env.DB, r, { folder: folder === "none" ? null : folder }));
  if (!(VIEWS as readonly string[]).includes(view)) throw bad("Unknown list.");
  return c.json(await listMeetings(c.env.DB, r, { view: view as View }));
});

for (const kind of ["folder", "meeting"] as const) {
  const key = `${kind}_id`;
  library.put(`/${kind}s/:id/star`, async (c) => {
    const it = await item(c, await mine(c));
    await c.env.DB.prepare(`INSERT INTO stars (user_id, ${key}, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`).bind(c.var.user.id, it.id, Date.now()).run();
    return c.body(null, 204);
  });
  library.delete(`/${kind}s/:id/star`, async (c) => {
    await c.env.DB.prepare(`DELETE FROM stars WHERE user_id = ? AND ${key} = ?`).bind(c.var.user.id, c.req.param("id")).run();
    return c.body(null, 204);
  });

  library.get(`/${kind}s/:id/sharing`, async (c) => { const { r, it } = await shareable(c); return c.json(await sharing(c.env.DB, r, kind, it.id, it.folderId)); });
  /** What the whole workspace may do with it. Only its owner decides, and something without an owner gets the person who closes it as one. */
  library.patch(`/${kind}s/:id/sharing`, async (c) => {
    const { everyone } = await json(c), { it } = await shareable(c), { user } = c.var;
    if (!isLevel(everyone)) throw bad("Unknown access level.");
    if (it.ownerId ? it.ownerId !== user.id : it.level < 2) throw bad("Only the owner can change who has access.", 403);
    const was = await c.env.DB.prepare(`SELECT everyone FROM ${kind}s WHERE id = ?`).bind(it.id).first<number>("everyone");
    changedOne(await c.env.DB.prepare(`UPDATE ${kind}s SET everyone = ?, owner_id = COALESCE(owner_id, ?) WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)`).bind(everyone, everyone < 2 ? user.id : null, it.id, user.id).run());
    if (was !== everyone) await log(c.env.DB, user, { action: "share", person: null, level: everyone }, { kind, id: it.id });
    return c.body(null, 204);
  });
  /** Gives one person access, changes it, or takes it away with level 0. */
  library.put(`/${kind}s/:id/sharing/:person`, async (c) => {
    const { level } = await json(c), { it } = await shareable(c), person = c.req.param("person"), { DB } = c.env;
    if (!isLevel(level)) throw bad("Unknown access level.");
    // Anyone may leave something that was shared with them.
    if (it.level < 2 && !(level === 0 && person === c.var.user.id)) throw bad("You can view this but not share it.", 403);
    const had = await DB.prepare(`SELECT level FROM grants WHERE ${key} = ? AND user_id = ?`).bind(it.id, person).first<number>("level");
    if (level === 0) await DB.prepare(`DELETE FROM grants WHERE ${key} = ? AND user_id = ?`).bind(it.id, person).run();
    else {
      changedOne(await DB.prepare(`INSERT INTO grants (user_id, ${key}, level, created_at) SELECT id, ?2, ?3, ?4 FROM users WHERE id = ?1 AND email IS NOT NULL ON CONFLICT (${key}, user_id) WHERE ${key} IS NOT NULL DO UPDATE SET level = excluded.level`).bind(person, it.id, level, Date.now()).run());
      if (!had && person !== c.var.user.id) later(c, mailShared(c.env, c.var.user, person, kind, it.id));
    }
    if ((had ?? 0) !== level) await log(DB, c.var.user, { action: "share", person, level }, { kind, id: it.id });
    return c.body(null, 204);
  });
}

/* ---------- trash ---------- */
const CLAIMED = -1;
/** Takes a record out of reach of "Restore" before it is deleted. False when somebody restored it first. */
export const claim = async (db: D1Database, id: string, before: number) => (await db.prepare(`UPDATE meetings SET deleted_at = ${CLAIMED} WHERE id = ? AND deleted_at < ?`).bind(id, before).run()).meta.changes > 0;
export async function deleteForever(env: Env, id: string) {
  const { DB, FILES, PROCESS } = env, m = await DB.prepare("SELECT status, run_id, upload_id FROM meetings WHERE id = ?").bind(id).first<{ status: Status; run_id: string | null; upload_id: string }>();
  if (!m) return;
  const attachment = await DB.prepare("SELECT upload_id FROM recorder_attachments WHERE meeting_id=?").bind(id).first<string>("upload_id");
  if (attachment) await FILES.resumeMultipartUpload(audioKey(id), attachment).abort().catch(() => undefined);
  if (m.status === "uploading" && m.upload_id) await FILES.resumeMultipartUpload(audioKey(id), m.upload_id).abort().catch(() => undefined);
  if (m.run_id && isWorking(m.status)) await PROCESS.get(m.run_id).then((i) => i.terminate()).catch(() => undefined);
  // Files go first: if this stops halfway the meeting is still listed and can be deleted again.
  for (let more = true; more;) { const { objects, truncated } = await FILES.list({ prefix: `${id}/` }); if (objects.length) await FILES.delete(objects.map((o) => o.key)); more = truncated; }
  await DB.prepare("DELETE FROM meetings WHERE id = ?").bind(id).run();
}
const trashed = async (c: C, id: string) => {
  const r = await mine(c), m = await oneMeeting<{ realFolder: string | null }>(c.env.DB, r, id, ", m.folder_id AS realFolder");
  if (!m?.deletedAt || m.level < 2) throw bad("Not found.", 404);
  return { name: m.name, open: m.everyone > 0 && (m.realFolder === null || (r.places.get(m.realFolder)?.everyone ?? 0) > 0) };
};
library.post("/trash/:id/restore", async (c) => {
  await trashed(c, c.req.param("id"));
  changedOne(await c.env.DB.prepare(`UPDATE meetings SET deleted_at = NULL, restored_at = ? WHERE id = ? AND deleted_at <> ${CLAIMED}`).bind(Date.now(), c.req.param("id")).run());
  await log(c.env.DB, c.var.user, { action: "restore" }, { kind: "meeting", id: c.req.param("id") });
  return c.body(null, 204);
});
library.delete("/trash/:id", async (c) => {
  const id = c.req.param("id"), { name, open } = await trashed(c, id);
  await deleteForever(c.env, id);
  await log(c.env.DB, c.var.user, { action: "delete", name: open ? name : null }, { kind: "meeting", id });
  return c.body(null, 204);
});
