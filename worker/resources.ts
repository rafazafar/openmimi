import { Hono } from "hono";
import type { Owned, Resources } from "../shared/resources";
import { entry } from "./events";
import { adminOnly, type App, bad, firstAdminSet, json, text } from "./http";

export const resources = new Hono<App>();
resources.use("/resources/*", adminOnly, firstAdminSet, async (c, next) => { if (!c.var.user.personal) throw bad("Personal accounts need Cloudflare Access.", 403); await next(); });

/** Only sums. An admin does not learn what a colleague keeps private. */
resources.get("/resources", async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT u.id, COALESCE(m.records, 0) AS records, COALESCE(m.trash, 0) AS trash, COALESCE(f.folders, 0) AS folders, COALESCE(m.bytes, 0) AS bytes
    FROM (SELECT id, name FROM users WHERE email IS NOT NULL UNION ALL SELECT NULL, NULL) u
    LEFT JOIN (SELECT owner_id, count(*) FILTER (WHERE deleted_at IS NULL) AS records, count(*) FILTER (WHERE deleted_at IS NOT NULL) AS trash, sum(size) AS bytes FROM meetings WHERE status <> 'uploading' GROUP BY owner_id) m ON m.owner_id IS u.id
    LEFT JOIN (SELECT owner_id, count(*) AS folders FROM folders GROUP BY owner_id) f ON f.owner_id IS u.id
    ORDER BY bytes DESC, u.name COLLATE NOCASE`).all<Owned & { id: string | null }>();
  const { id: _, ...unowned } = results.find((x) => x.id === null)!;
  return c.json<Resources>({ people: results.filter((x): x is Owned & { id: string } => x.id !== null), unowned });
});

/** Makes one person the owner of everything another one owns. */
resources.post("/resources/transfer", async (c) => {
  const b = await json(c), from = text(b.from, "Person", 80), to = text(b.to, "Person", 80), { DB } = c.env, me = c.var.user, now = Date.now();
  if (typeof b.keep !== "boolean") throw bad("Unknown setting.");
  if (from === to) throw bad("Choose two different people.");
  // Owning a record opens it, and being an admin is not a reason to read what others keep private.
  if (to === me.id) throw bad("Another admin has to transfer records to you.", 403);
  const { results } = await DB.prepare("SELECT id FROM users WHERE id IN (?, ?) AND email IS NOT NULL").bind(from, to).all();
  if (results.length < 2) throw bad("This person does not exist.", 404);
  // An upload that is still running stays with the person sending it.
  const records = "owner_id = ?1 AND status <> 'uploading' AND COALESCE(deleted_at, 0) >= 0", n = await DB.prepare(`SELECT (SELECT count(*) FROM meetings WHERE ${records}) AS records, (SELECT count(*) FROM folders WHERE owner_id = ?1) AS folders`).bind(from).first<{ records: number; folders: number }>();
  if (!n?.records && !n?.folders) throw bad("There is nothing to transfer.", 409);
  // The new owner has everything through owning it. A grant left behind would outlast the next transfer.
  const grants = (key: "meeting_id" | "folder_id", which: string) => [
    DB.prepare(`DELETE FROM grants WHERE user_id IN (?1, ?2) AND ${key} IN (${which})`).bind(from, to),
    ...(b.keep ? [DB.prepare(`INSERT INTO grants (user_id, ${key}, level, created_at) SELECT ?1, id, 2, ?2 FROM (${which})`).bind(from, now)] : []),
  ];
  await DB.batch([
    ...grants("meeting_id", `SELECT id FROM meetings WHERE ${records}`), ...grants("folder_id", "SELECT id FROM folders WHERE owner_id = ?1"),
    // Their age starts again, so the deletion rules of the new owner do not take them the same night.
    DB.prepare(`UPDATE meetings SET owner_id = ?2, restored_at = ?3, deleted_at = iif(deleted_at IS NULL, NULL, ?3) WHERE ${records}`).bind(from, to, now),
    DB.prepare("UPDATE folders SET owner_id = ?2 WHERE owner_id = ?1").bind(from, to),
    entry(DB, me, { action: "transfer", to, ...n, kept: b.keep }, { kind: "person", id: from }),
  ]);
  return c.json(n);
});
