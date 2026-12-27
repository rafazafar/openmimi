import * as repo from "./repositories/jobs";
import { Hono, type Context } from "hono";
import { failures, services, type Call, type Job, type Piece, type Track } from "../shared/runner";
import type { Language } from "../shared/meetings";
import { bad, json } from "./http";
import { dispatch } from "./dispatch";
import { insertMeeting } from "./ingest";
import type { User } from "./auth";
import { folderLevel, reach } from "./access";
import { startRun } from "./meetings/lifecycle";

export type RunnerApp = { Bindings: Env; Variables: { key: string; instance: string } };
export async function enqueue(
  env: Env,
  user: User,
  call: Call,
  folder?: unknown,
  event?: unknown,
  language: Language = "auto",
) {
  const db = env.DB,
    id = crypto.randomUUID(),
    busy = call.service === "discord" ? "discord:" + call.guild : call.service === "meet" ? call.url : id;
  if (folder && (typeof folder !== "string" || folderLevel(await reach(db, user), folder) !== 2))
    throw bad("Cannot record in this project.", 403);
  const existing = () => repo.activeCall(db).bind(busy).first<string>("meeting");
  if (await existing()) throw bad("Already recording.", 409);
  if (!(await dispatch(env).online()).some((s) => s.capacity[call.service]))
    throw bad("No runner is available.", 503);
  const meeting = await insertMeeting(env, user, {
    id,
    filename: call.service + ".mp3",
    language,
    contentType: "audio/mpeg",
    size: 0,
    folderId: folder,
    uploadId: null,
    url: null,
    event,
  });
  try {
    await db.batch([
      meeting,
      repo.insertJob(db).bind(id, id, user.id, call.service, JSON.stringify(call), busy, Date.now()),
    ]);
  } catch (e) {
    if (await existing()) throw bad("Already recording.", 409);
    throw e;
  }
  await dispatch(env).ring();
  return id;
}
export async function stop(env: Env, id: string, owner: string) {
  const changes = await repo.requestStop(env.DB).bind(id, owner).first();
  if (!changes) throw bad("No active call.", 404);
  await dispatch(env).ring("stop:" + id);
}
export const jobRoutes = new Hono<RunnerApp>();
const lease = 60000;
type Row = Omit<Job, "call"> & { call: string | null; owner: string; stopping: number };

function authority(c: Context<RunnerApp>, attempt: unknown) {
  if (!Number.isSafeInteger(attempt)) throw bad("Missing attempt.");
  return [c.req.param("id"), c.var.key, c.var.instance, attempt, Date.now()];
}
function stale(): never {
  throw bad("Lease lost.", 409);
}
async function holder(c: Context<RunnerApp>, attempt: unknown) {
  return (
    (await repo
      .holder(c.env.DB)
      .bind(...authority(c, attempt))
      .first<Row>()) ?? stale()
  );
}
jobRoutes.post("/claim", async (c) => {
  const b = await json(c),
    can = services.filter((s) => Array.isArray(b.services) && b.services.includes(s)),
    now = Date.now();
  const j = await repo
    .claim(c.env.DB)
    .bind(c.var.key, c.var.instance, now + lease, JSON.stringify(can), now, now)
    .first<Row>();
  if (!j) return c.json(null);
  await dispatch(c.env).schedule(now + lease);
  const started = await repo.started(c.env.DB).bind(j.meeting).first<number>("created_at");
  return c.json({
    ...j,
    started,
    call: j.call && JSON.parse(j.call),
    token: j.service === "discord" ? c.env.DISCORD_TOKEN : undefined,
  });
});
jobRoutes.post("/jobs/:id/renew", async (c) => {
  const b = await json(c);
  if (!["joining", "lobby", "announcing", "recording", "finishing"].includes(String(b.phase)))
    throw bad("Invalid phase.");
  const j = await repo
    .renew(c.env.DB)
    .bind(Date.now() + lease, b.phase, ...authority(c, b.attempt))
    .first<{ stopping: number }>();
  return c.json({ stop: !j || !!j.stopping, lost: !j });
});
const pieceKey = (id: string, p: Pick<Piece, "attempt" | "track" | "n">) =>
  id + "/pieces/" + p.attempt + "/" + p.track + "/" + p.n;
jobRoutes.put("/jobs/:id/:attempt/:track/:n", async (c) => {
  const { id, track } = c.req.param(),
    attempt = Number(c.req.param("attempt")),
    n = Number(c.req.param("n")),
    at = Number(c.req.header("x-at")),
    size = Number(c.req.header("content-length"));
  if (
    !/^(mixed|\d{1,20})$/.test(track) ||
    ![attempt, n, at].every((v) => Number.isSafeInteger(v) && v >= 0) ||
    !(size > 0 && size <= 480000 && size % 2 === 0)
  )
    throw bad("Invalid piece.");
  const db = c.env.DB;
  if (!(await repo.canUpload(db).bind(id, attempt, c.var.key, c.var.instance).first()))
    throw bad("Wrong attempt.", 403);
  const name = track === "mixed" ? null : decodeURIComponent(c.req.header("x-name") ?? track).slice(0, 80);
  const key = pieceKey(id, { attempt, n, track });
  const object = await c.env.FILES.put(key, c.req.raw.body, {
    onlyIf: { etagDoesNotMatch: "*" },
    customMetadata: { at: String(at), name: name ?? "" },
  });
  const meta = (object ?? (await c.env.FILES.head(key)))!.customMetadata!;
  const inserted = await repo
    .insertPiece(db)
    .bind(id, attempt, track, n, Number(meta.at), meta.name || null)
    .run();
  if (inserted.meta.changes) await dispatch(c.env).schedule(Date.now() + 15000);
  return c.body(null, 204);
});
jobRoutes.get("/jobs/:id/pieces", async (c) => {
  const j = await holder(c, Number(c.req.query("attempt")));
  if (j.service !== "finish") throw bad("Finish jobs only.", 403);
  const db = c.env.DB,
    index = c.req.query("piece");
  if (index) {
    const p = await repo.piece(db).bind(j.meeting, index).first<Piece>();
    if (!p) throw bad("Missing piece.", 404);
    const file = await c.env.FILES.get(pieceKey(j.meeting, p));
    if (!file) throw bad("Missing file.", 404);
    return new Response(file.body);
  }
  return c.json((await repo.listPieces(db).bind(j.meeting).all()).results);
});
const output = (j: Row, file: string) => j.meeting + "/finish/" + j.attempt + "/" + file;
jobRoutes.put("/jobs/:id/output/:file", async (c) => {
  const j = await holder(c, Number(c.req.query("attempt"))),
    file = c.req.param("file");
  if (
    j.service !== "finish" ||
    !/^((mixed|\d{1,20})|playback)\.mp3$/.test(file) ||
    !Number(c.req.header("content-length"))
  )
    throw bad("Invalid output.");
  await c.env.FILES.put(output(j, file), c.req.raw.body, {
    httpMetadata: { contentType: "audio/mpeg" },
    onlyIf: { etagDoesNotMatch: "*" },
  });
  return c.body(null, 204);
});
function validTrack(t: Track) {
  return (
    t &&
    t.file === (t.person?.id ?? "mixed") + ".mp3" &&
    (t.person === null ||
      (t.person &&
        typeof t.person.id === "string" &&
        /^\d{1,20}$/.test(t.person.id) &&
        typeof t.person.name === "string" &&
        t.person.name.length <= 80)) &&
    Array.isArray(t.parts) &&
    t.parts.length > 0 &&
    t.parts.every(
      (p) => p && [p.at, p.from, p.length].every((n) => Number.isFinite(n) && n >= 0) && p.length > 0,
    )
  );
}
jobRoutes.post("/jobs/:id/end", async (c) => {
  const b = await json(c),
    j = await holder(c, b.attempt),
    db = c.env.DB;
  let state = "done",
    failure = b.failure ?? null,
    tracks = null,
    size = 0;
  if (failure !== null && !failures.some((f) => f === failure)) throw bad("Unknown failure.");
  if (b.handoff && !j.stopping) state = "waiting";
  else if (j.service !== "finish") {
    if (!(await repo.hasPieces(db).bind(j.id).first())) {
      state = j.stopping ? "cancelled" : "failed";
      failure ??= j.stopping ? "call-ended" : "nobody-spoke";
    }
  } else if (failure) state = "failed";
  else {
    if (
      !Array.isArray(b.tracks) ||
      !b.tracks.length ||
      !b.tracks.every(validTrack) ||
      new Set(b.tracks.map((t) => t.file)).size !== b.tracks.length
    )
      throw bad("Invalid tracks.");
    const list = b.tracks as Track[];
    for (const track of list) {
      track.file = output(j, track.file);
      if (!(await c.env.FILES.head(track.file))) throw bad("Missing track.");
    }
    tracks = JSON.stringify(list);
    size = (await c.env.FILES.head(output(j, "playback.mp3")))?.size ?? 0;
    if (!size) throw bad("Missing playback.");
  }
  const update = repo.endJob(db).bind(state, failure, tracks, Date.now(), ...authority(c, b.attempt));
  const commit = [update];
  if (state === "failed" || state === "cancelled") commit.push(repo.failMeeting(db).bind(failure, j.meeting));
  if (size) {
    await startRun(c.env, j.owner, j.meeting, "upload", {
      origin: new URL(c.req.url).origin,
      finish: { update, size },
    });
  } else {
    const result = await db.batch(commit);
    if (!result[0]!.meta.changes) stale();
    await dispatch(c.env).ring();
  }
  return c.body(null, 204);
});
