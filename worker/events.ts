import { Hono } from "hono";
import { type Event, EVENT_DAYS, EVENTS_AT_ONCE, GROUPS, type Happening, isGroup, type Target } from "../shared/events";
import { folderLevel, reach, readableNames } from "./access";
import type { User } from "./auth";
import { adminOnly, type App, bad, firstAdminSet } from "./http";

const DAY = 86_400_000, HALF_HOUR = 1_800_000;
/** Opening the same record again and again is written down once. The page also asks for a record every few seconds while it is being transcribed. */
const REPEATS: ReadonlySet<Happening["action"]> = new Set(["view", "visit", "export"]);

/** For use inside a batch, so that a change and its entry in the log happen together or not at all. */
export function entry(db: D1Database, who: Pick<User, "id"> | null, { action, ...detail }: Happening, target: Target) {
  const now = Date.now(), values = [now, who?.id ?? null, action, target?.kind ?? null, target?.id ?? null, JSON.stringify(detail)], insert = "INSERT INTO events (at, user_id, action, kind, target_id, detail)";
  return REPEATS.has(action)
    ? db.prepare(`${insert} SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE NOT EXISTS (SELECT 1 FROM events WHERE target_id = ?5 AND action = ?3 AND at > ?7 AND user_id IS ?2 AND detail = ?6)`).bind(...values, now - HALF_HOUR)
    : db.prepare(`${insert} VALUES (?, ?, ?, ?, ?, ?)`).bind(...values);
}
/** Writes down what has already happened. A log that cannot be written must not undo it. */
export async function log(db: D1Database, who: Pick<User, "id"> | null, what: Happening, target: Target) {
  await entry(db, who, what, target).run().catch((e) => console.error("Not logged", what.action, target?.id, e));
}
/** A deletion rule can take any number of records at once. */
export const logTrashed = (db: D1Database, ids: string[]) => db.prepare("INSERT INTO events (at, action, kind, target_id, detail) SELECT ?1, 'trash', 'meeting', value, '{}' FROM json_each(?2)").bind(Date.now(), JSON.stringify(ids)).run().catch((e) => console.error("Not logged", ids.length, e));
/** Old entries go once a day. */
export const forgetOld = (db: D1Database) => db.prepare("DELETE FROM events WHERE at < ?").bind(Date.now() - EVENT_DAYS * DAY).run();

type Row = { id: number; at: number; userId: string | null; action: string; kind: NonNullable<Target>["kind"] | null; target: string | null; detail: string };
export const events = new Hono<App>();
/** The newest entries first. `before` is the last one already seen. */
events.get("/events", adminOnly, firstAdminSet, async (c) => {
  const q = c.req.query(), { DB } = c.env, before = Number(q.before ?? Number.MAX_SAFE_INTEGER), limit = Number(q.limit ?? 50);
  if (!Number.isSafeInteger(before) || !Number.isInteger(limit) || limit < 1 || limit > EVENTS_AT_ONCE || (q.group !== undefined && !isGroup(q.group))) throw bad("Unknown list.");
  const { results } = await DB.prepare(`SELECT id, at, user_id AS userId, action, kind, target_id AS target, detail FROM events
    WHERE id < ?1 AND (?2 IS NULL OR user_id = ?2) AND (?3 IS NULL OR action IN (SELECT value FROM json_each(?3))) ORDER BY id DESC LIMIT ?4`)
    .bind(before, q.user ?? null, isGroup(q.group) ? JSON.stringify(GROUPS[q.group]) : null, limit + 1).all<Row>();
  const shown = results.slice(0, limit), ids = (kind: string) => [...new Set(shown.filter((e) => e.kind === kind).map((e) => e.target!))];
  const r = await reach(DB, c.var.user), records = await readableNames(DB, r, ids("meeting"));
  const target = (e: Row): Event["target"] => {
    if (!e.kind || e.target === null) return null;
    const on = { kind: e.kind, id: e.target };
    if (e.kind === "person") return { ...on, name: null, state: "open" };
    const folder = r.rows.get(e.target), found = e.kind === "folder" ? folder && { name: folderLevel(r, folder.id) > 0 ? folder.name : null, trashed: 0 } : records.get(e.target);
    return { ...on, name: found?.name ?? null, state: !found ? "gone" : found.name === null ? "hidden" : found.trashed ? "trashed" : "open" };
  };
  return c.json({ events: shown.map((e): Event => ({ id: e.id, at: e.at, userId: e.userId, target: target(e), what: { action: e.action, ...JSON.parse(e.detail) } as Happening })), more: results.length > limit });
});
