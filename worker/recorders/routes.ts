import { manifests } from "../../shared/recorders/catalog";
import {readQuery,preferences} from "./query";
import { type Context, Hono } from "hono";
import { pathId } from "../../shared/recorders/http";
import { field } from "../../shared/recorders/normalize";
import type { IngestResult } from "../../shared/recorders/types";
import { type App, bad } from "../http";
import { body, recorderError } from "./body";
import { cloud } from "./providers";
import { resolveSource } from "./connections";
import { arm } from "./live";
import { management } from "./management";
import { accessible, current } from "./store";
import { enqueue } from "./sync";

export const recorders = new Hono<App>().basePath("/recorders");
recorders.onError(recorderError);
recorders.route("/", management);
const mine = (c: Context<App>, need: "metadata" | "cloud" = "metadata") =>
  resolveSource(c.env, c.req.param("source")!, c.var.user.id, need, new URL(c.req.url).origin);
recorders.post("/:source/list", async (c) => {
  const s = await mine(c, "cloud"), b = await body(c.req.raw), query = readQuery(s, b), adapter = cloud(s);
  try {
    const page = await adapter.list!({ ...query, cursor: b.cursor == null ? undefined : field(b.cursor, 2048) }, c.req.raw.signal);
    if (page.items.length > query.limit) throw bad("Recorder returned too many records.", 502);
    return c.json(page);
  } finally { await adapter.close?.(); }
});
for (const operation of ["pull", "sync"] as const) recorders.post("/:source/" + operation, async (c) => {
  const s = await mine(c, "cloud"), b = await body(c.req.raw), query = readQuery(s, b), selection = preferences(s, b.selection);
  if (manifests[s.provider].preview && b.expectedFolderId !== (s.folderId ?? null)) throw bad("Review the destination.", 409);
  await cloud(s).close?.();
  await current(c.env, c.var.user, s);
  const ref = operation === "pull" ? { kind: query.kind!, externalId: field(b.externalId) } : undefined;
  if (ref && !manifests[s.provider].opaqueId) pathId(ref.externalId);
  const job = await enqueue(c.env, s, { operation, query, selection, ref, restart: b.restart === true });
  return c.json({ job }, 202);
});
recorders.get("/jobs/:id", async (c) => {
  const row = await c.env.DB.prepare("SELECT state, result FROM recorder_jobs WHERE id=? AND user_id=?").bind(c.req.param("id"), c.var.user.id).first<{ state: string; result: string | null }>();
  if (!row) throw bad("Unknown recorder job.", 404);
  const result: { items?: IngestResult[] } | null = row.result && JSON.parse(row.result);
  for (const item of result?.items ?? []) if (item.id && !await accessible(c.env.DB, c.var.user, item.id)) delete item.id;
  return c.json({ state: row.state, result });
});
recorders.post("/:source/live/start", async (c) => {
  const s = await mine(c);
  await current(c.env, c.var.user, s);
  if (!s.paths.includes("omi-push")) throw bad("Live capture disabled.", 403);
  return c.json({ capture: await arm(c.env, s, (await body(c.req.raw)).sessionId) }, 201);
});
recorders.post("/:source/live/:capture/finish", async (c) => {
  const s = await mine(c);
  await current(c.env, c.var.user, s);
  if (!s.paths.includes("omi-push")) throw bad("Live capture disabled.", 403);
  if (c.req.raw.body) await body(c.req.raw);
  const capture = field(c.req.param("capture"), 64);
  return c.json({ job: await enqueue(c.env, s, { operation: "live", capture }) }, 202);
});
