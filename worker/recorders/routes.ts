import { type Context, Hono } from "hono";
import { page, pathId } from "../../shared/recorders/http";
import { check, field, list, object } from "../../shared/recorders/normalize";
import type { Fields } from "../../shared/recorders/ports";
import type { IngestResult, Query, Selection } from "../../shared/recorders/types";
import { type App, bad } from "../http";
import { body, recorderError } from "./body";
import { cloud, type Source } from "./config";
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
function readQuery(s: Source, b: Fields): Query & { limit: number } {
  const defaults = { comu: "notes", storage: "files", omi: "conversations", pocket: "recordings", plaud: "files", essential: "notes", onemira: "sessions", clip: "files", hidock: "files" };
  const kind = field(b.kind ?? defaults[s.provider]);
  check(kind === defaults[s.provider] || (s.provider === "omi" && ["memories", "daily-summaries"].includes(kind)));
  const q = { kind, limit: b.limit == null ? 10 : Number(b.limit), start: b.start == null ? undefined : field(b.start), end: b.end == null ? undefined : field(b.end),
    tags: b.tags == null ? undefined : list(b.tags).map((v) => field(v)) };
  check(!q.tags?.length || s.provider === "pocket", "Tag filtering unavailable.");
  check(!(q.start || q.end) || s.provider === "plaud" || s.provider === "pocket" || (s.provider === "omi" && kind !== "memories"), "Date filtering unavailable.");
  check(q.limit <= 20 && (!q.tags || q.tags.length <= 20));
  page(q);
  return q;
}
function preferences(s: Source, input: unknown): Selection {
  const b = object(input ?? {});
  for (const k of ["audio", "summary", "transcript"]) check(b[k] === undefined || typeof b[k] === "boolean");
  check(b.summaryId == null || s.provider === "pocket", "Summary selection unavailable.");
  check(!b.audio || (s.provider === "pocket" && s.audioHosts.length), "Audio download unavailable.");
  return { audio: b.audio === true, transcript: b.transcript !== false, summary: b.summary !== false,
    summaryId: b.summaryId == null ? undefined : field(b.summaryId) };
}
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
  if (s.provider === "comu" && b.expectedFolderId !== (s.folderId ?? null)) throw bad("Review the destination.", 409);
  await cloud(s).close?.();
  await current(c.env, c.var.user, s);
  const ref = operation === "pull" ? { kind: query.kind!, externalId: field(b.externalId) } : undefined;
  if (ref && s.provider !== "essential") pathId(ref.externalId);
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
