import * as queries from "./repositories/workspace";
import { Hono } from "hono";
import { DEFAULT_KNOWLEDGE_AUTO, type WorkspaceSettings } from "../shared/accounts";
import { log } from "./events";
import { adminOnly, type App, bad, json, sendPicture, storePicture, text } from "./http";

const DEFAULTS: WorkspaceSettings = {
  name: "OpenMimi",
  logo: null,
  newRecords: "everyone",
  recordVideo: false,
  knowledgeAuto: DEFAULT_KNOWLEDGE_AUTO,
  publicLinks: false,
};
export async function getWorkspace(db: D1Database): Promise<WorkspaceSettings> {
  const { results } = await queries.settings(db).all<{ key: string; value: string }>();
  return { ...DEFAULTS, ...Object.fromEntries(results.map((r) => [r.key, JSON.parse(r.value)])) };
}
const setWorkspace = (db: D1Database, change: Partial<WorkspaceSettings>) =>
  db.batch(Object.entries(change).map(([k, v]) => queries.save(db, k, JSON.stringify(v))));

export const workspace = new Hono<App>();
workspace.patch("/workspace", adminOnly, async (c) => {
  const b = await json(c),
    change: Partial<WorkspaceSettings> = {};
  if (b.name !== undefined) change.name = text(b.name, "Name", 60);
  if (b.newRecords !== undefined) {
    if (b.newRecords !== "everyone" && b.newRecords !== "private") throw bad("Unknown setting.");
    change.newRecords = b.newRecords;
  }
  if (b.knowledgeAuto !== undefined) {
    if (typeof b.knowledgeAuto !== "boolean") throw bad("Unknown setting.");
    change.knowledgeAuto = b.knowledgeAuto;
  }
  if (b.recordVideo !== undefined) {
    if (typeof b.recordVideo !== "boolean") throw bad("Unknown setting.");
    change.recordVideo = b.recordVideo;
  }
  if (b.publicLinks !== undefined) {
    if (typeof b.publicLinks !== "boolean") throw bad("Unknown setting.");
    change.publicLinks = b.publicLinks;
  }
  const was = await getWorkspace(c.env.DB);
  if (Object.keys(change).length) await setWorkspace(c.env.DB, change);
  for (const k of Object.keys(change) as (keyof WorkspaceSettings)[])
    if (change[k] !== was[k])
      await log(c.env.DB, c.var.user, { action: "setting", key: k, value: change[k]! }, null);
  return c.body(null, 204);
});
const LOGO = "workspace/logo";
workspace.put("/workspace/logo", adminOnly, async (c) => {
  await storePicture(c, LOGO);
  const logo = Date.now();
  await setWorkspace(c.env.DB, { logo });
  await log(c.env.DB, c.var.user, { action: "setting", key: "logo", value: logo }, null);
  return c.body(null, 204);
});
workspace.delete("/workspace/logo", adminOnly, async (c) => {
  await setWorkspace(c.env.DB, { logo: null });
  await log(c.env.DB, c.var.user, { action: "setting", key: "logo", value: null }, null);
  await c.env.FILES.delete(LOGO);
  return c.body(null, 204);
});
workspace.get("/workspace/logo", (c) => sendPicture(c, LOGO));
