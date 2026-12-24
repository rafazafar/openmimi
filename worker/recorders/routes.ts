import { type Context, Hono } from "hono";
import { descriptor } from "../../shared/recorders/catalog";
import { page, pathId } from "../../shared/recorders/http";
import { check, field, list, normalizeRecording, object } from "../../shared/recorders/normalize";
import type { Fields } from "../../shared/recorders/ports";
import type { IngestResult, Query, Selection } from "../../shared/recorders/types";
import { PART_SIZE } from "../../shared/types";
import { folderLevel, reach } from "../access";
import { type App, bad } from "../http";
import { attach } from "./attach";
import { body, recorderError } from "./body";
import { cloud, type Source, source, status } from "./config";
import { finish, openClaim, reserve } from "./import";
import { arm } from "./live";
import { accessible } from "./store";
import { enqueue } from "./sync";

export const recorders = new Hono<App>().basePath("/recorders");
recorders.onError(recorderError);
const mine = (c: Context<App>) => source(c.env, c.req.param("source")!, c.var.user.id);
const proof = (c: Context<App>) => {
  const value = c.req.header("X-Recorder-Claim");
  if (!value) throw bad("Missing recorder claim.", 401);
  return value;
};
function readQuery(s: Source, b: Fields): Query & { limit: number } {
  const defaults = { omi: "conversations", pocket: "recordings", plaud: "files", essential: "notes", onemira: "sessions", clip: "files", hidock: "files" };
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
function manifest(s: Source, b: Fields) {
  const paths = s.paths.map(descriptor).filter((p) => p.runtime === "local" || (p.runtime === "both" && s.local));
  if (!paths.length) throw bad("Local imports disabled.", 403);
  const raw = object(b.recording ?? b);
  check(["owner", "ownerId", "userId", "meetingId", "sourceId", "url", "sourceUrl", "folderId"].every((k) => !(k in raw) && !(k in b)), "Unexpected import field.");
  check(raw.provider === undefined || raw.provider === s.provider);
  if (raw.audio && !paths.some((p) => p.capabilities.audio)) throw bad("Local audio disabled.", 403);
  check(!raw.audio || raw.createdAt != null, "An audio manifest needs a stable creation time.");
  const m = normalizeRecording({ ...raw, provider: s.provider });
  // Only accept collections the configured local adapter produces.
  const kind = s.provider === "onemira" ? "sessions" : s.provider === "omi" ? "live" : "files";
  check(m.kind === kind, "Unexpected recording kind.");
  check(!m.segments.length || paths.some((p) => p.capabilities.transcript), "Local transcripts disabled.");
  check(!m.summary || paths.some((p) => p.capabilities.summary), "Local minutes disabled.");
  return m;
}

recorders.get("/", async (c) => {
  const result = status(c.env, c.var.user);
  const checkpoints = await c.env.DB.prepare("SELECT source_id AS source,updated_at AS updatedAt,cursor IS NOT NULL AS more FROM recorder_checkpoints WHERE user_id=?").bind(c.var.user.id).all();
  return c.json({ ...result, checkpoints: checkpoints.results });
});
recorders.post("/:source/list", async (c) => {
  const s = mine(c), b = await body(c.req.raw), query = readQuery(s, b), adapter = cloud(s);
  try {
    const page = await adapter.list!({ ...query, cursor: b.cursor == null ? undefined : field(b.cursor, 2048) }, c.req.raw.signal);
    if (page.items.length > query.limit) throw bad("Recorder returned too many records.", 502);
    return c.json(page);
  } finally { await adapter.close?.(); }
});
for (const operation of ["pull", "sync"] as const) recorders.post("/:source/" + operation, async (c) => {
  const s = mine(c), b = await body(c.req.raw), query = readQuery(s, b), selection = preferences(s, b.selection);
  await cloud(s).close?.();
  if (s.folderId && folderLevel(await reach(c.env.DB, c.var.user), s.folderId) !== 2) throw bad("Cannot import into this folder.", 403);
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
recorders.post("/:source/import", async (c) => {
  const s = mine(c), b = await body(c.req.raw), m = manifest(s, b);
  const result = await (b.attach === true ? attach : reserve)(c.env, c.var.user, s, m, b.attempt == null ? crypto.randomUUID() : field(b.attempt));
  return c.json(result, result.status === "created" || result.claim ? 201 : result.status === "pending" ? 202 : 200);
});
recorders.put("/:source/uploads/:id/parts/:n", async (c) => {
  const { id, n } = c.req.param(), part = Number(n), length = Number(c.req.header("content-length"));
  const { upload, size } = await openClaim(c.env, c.var.user, mine(c), id, proof(c));
  if (!Number.isInteger(part) || part < 1 || !c.req.raw.body || length <= 0 || length !== Math.min(PART_SIZE, size - (part - 1) * PART_SIZE)) throw bad("Invalid upload part.");
  return c.json(await upload.uploadPart(part, c.req.raw.body));
});
recorders.post("/:source/uploads/:id/finish", async (c) => {
  const s = mine(c), b = await body(c.req.raw), m = manifest(s, b);
  const result = await finish(c.env, c.var.user, s, c.req.param("id"), proof(c), m, b.parts, new URL(c.req.url).origin);
  return c.json(result, result.status === "enriched" || m.summary || m.segments.length ? 200 : 202);
});
recorders.post("/:source/live/start", async (c) => {
  const s = mine(c);
  if (!s.paths.includes("omi-push")) throw bad("Live capture disabled.", 403);
  return c.json({ capture: await arm(c.env, s, (await body(c.req.raw)).sessionId) }, 201);
});
recorders.post("/:source/live/:capture/finish", async (c) => {
  const s = mine(c);
  if (!s.paths.includes("omi-push")) throw bad("Live capture disabled.", 403);
  if (c.req.raw.body) await body(c.req.raw);
  const capture = field(c.req.param("capture"), 64);
  return c.json({ job: await enqueue(c.env, s, { operation: "live", capture }) }, 202);
});
