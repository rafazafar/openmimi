import { Hono } from "hono";
import type { WorkspaceSettings } from "../shared/types";
import { type App, bad, json } from "./http";

const DEFAULTS: WorkspaceSettings = { newRecords: "everyone" };
export async function getWorkspace(db: D1Database): Promise<WorkspaceSettings> {
  const { results } = await db.prepare("SELECT key, value FROM workspace").all<{ key: string; value: string }>();
  return { ...DEFAULTS, ...Object.fromEntries(results.map((r) => [r.key, JSON.parse(r.value)])) };
}
const setWorkspace = (db: D1Database, change: Partial<WorkspaceSettings>) =>
  db.batch(Object.entries(change).map(([k, v]) => db.prepare("INSERT INTO workspace VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value").bind(k, JSON.stringify(v))));

export const workspace = new Hono<App>();
workspace.patch("/workspace", async (c) => {
  const b = await json(c), change: Partial<WorkspaceSettings> = {};
  if (b.newRecords !== undefined) { if (b.newRecords !== "everyone" && b.newRecords !== "private") throw bad("Unknown setting."); change.newRecords = b.newRecords; }
  if (Object.keys(change).length) await setWorkspace(c.env.DB, change);
  return c.body(null, 204);
});
