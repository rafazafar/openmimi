import { type Context, Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { folderHeight, folderPath, isLanguage, isWorking, MAX_FOLDER_DEPTH, MAX_SIZE, PART_SIZE, type Language, type Session, type Status, type UploadedPart } from "../shared/types";
import { type App, COOKIE, isSignedIn, missingSettings, passwordMatches, startSession, usesAccess } from "./auth";
import { audioKey, getMeeting, getUsage, listFolders, listMeetings } from "./db";
import type { ProcessParams } from "./process";

export { ProcessMeeting } from "./process";

const app = new Hono<App>().basePath("/api");
const bad = (message: string, status: 400 | 401 | 404 | 409 | 413 | 429 | 503 = 400) => new HTTPException(status, { message });

async function json(c: Context<App>): Promise<Record<string, unknown>> {
  const v: unknown = await c.req.json().catch(() => null);
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw bad("Expected a JSON object.");
  return v as Record<string, unknown>;
}
function text(v: unknown, field: string, max: number): string {
  if (typeof v !== "string" || !v.trim() || v.length > max) throw bad(`${field} must be 1 to ${max} characters.`);
  return v.trim();
}
function changedOne(r: D1Result) { if (r.meta.changes === 0) throw bad("Not found.", 404); }

app.use(secureHeaders());
app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
  console.error(e);
  return c.json({ error: "Something went wrong on the server." }, 500);
});
app.notFound((c) => c.json({ error: "Not found." }, 404));

// Other sites cannot add this header without permission, so they cannot make a signed-in browser change anything here.
app.use(async (c, next) => { if (c.req.method !== "GET" && !c.req.header("x-requested-with")) throw bad("Missing X-Requested-With header."); await next(); });

app.get("/session", async (c) => c.json<Session>({ signedIn: await isSignedIn(c), missing: missingSettings(c.env), access: usesAccess(c.env), summaries: Boolean(c.env.OPENAI_API_KEY) }));
app.post("/login", async (c) => {
  if (usesAccess(c.env)) throw bad("This site signs people in with Cloudflare Access.");
  if (!c.env.APP_PASSWORD) throw bad("Set APP_PASSWORD on the server first.", 503);
  const { success } = await c.env.LOGIN_LIMIT.limit({ key: c.req.header("cf-connecting-ip") ?? "local" });
  if (!success) throw bad("Too many attempts. Wait a minute and try again.", 429);
  if (!(await passwordMatches(text((await json(c)).password, "Password", 500), c.env.APP_PASSWORD))) throw bad("That password is not right.", 401);
  await startSession(c);
  return c.body(null, 204);
});
app.post("/logout", (c) => { deleteCookie(c, COOKIE, { path: "/" }); return c.body(null, 204); });

for (const path of ["/meetings/*", "/folders/*", "/usage"]) app.use(path, async (c, next) => { if (!(await isSignedIn(c))) throw bad("Sign in first.", 401); await next(); });

app.get("/usage", async (c) => c.json(await getUsage(c.env.DB)));

app.get("/folders", async (c) => c.json(await listFolders(c.env.DB)));
/** Reads where a folder should go: null is the top level, undefined leaves it alone. */
const parent = (v: unknown) => (v === undefined || v === null ? v : text(v, "Folder", 80));
async function checkPlace(db: D1Database, to: string | null, moving?: string) {
  if (to === null) return;
  const all = await listFolders(db), path = folderPath(all, to);
  if (!path.length) throw bad("That folder no longer exists.", 404);
  if (moving && path.some((f) => f.id === moving)) throw bad("A folder cannot be moved into itself.");
  if (path.length + (moving ? folderHeight(all, moving) : 1) > MAX_FOLDER_DEPTH) throw bad(`Folders can go ${MAX_FOLDER_DEPTH} levels deep.`);
}
app.post("/folders", async (c) => {
  const b = await json(c), name = text(b.name, "Name", 100), to = parent(b.parentId) ?? null, id = crypto.randomUUID();
  await checkPlace(c.env.DB, to);
  await c.env.DB.prepare("INSERT INTO folders (id, name, parent_id, created_at) VALUES (?, ?, ?, ?)").bind(id, name, to, Date.now()).run();
  return c.json({ id }, 201);
});
app.patch("/folders/:id", async (c) => {
  const b = await json(c), id = c.req.param("id"), name = b.name === undefined ? null : text(b.name, "Name", 100), to = parent(b.parentId);
  if (to !== undefined) await checkPlace(c.env.DB, to, id);
  // Checked again inside the write, so two moves at the same moment cannot put two folders inside each other.
  const safe = "?4 NOT IN (WITH RECURSIVE up (id) AS (SELECT ?3 UNION SELECT f.parent_id FROM folders f JOIN up ON f.id = up.id) SELECT id FROM up WHERE id IS NOT NULL)";
  changedOne(await c.env.DB.prepare(`UPDATE folders SET name = COALESCE(?1, name), parent_id = iif(?2, ?3, parent_id) WHERE id = ?4 AND (NOT ?2 OR ${safe})`).bind(name, Number(to !== undefined), to ?? null, id).run());
  return c.body(null, 204);
});
/** Removes only the folder. What was in it moves up one level, so deleting a folder never deletes a meeting. */
app.delete("/folders/:id", async (c) => {
  const id = c.req.param("id"), up = "(SELECT parent_id FROM folders WHERE id = ?1)", { DB } = c.env;
  await DB.batch([
    DB.prepare(`UPDATE meetings SET folder_id = ${up} WHERE folder_id = ?1`).bind(id),
    DB.prepare(`UPDATE folders SET parent_id = ${up} WHERE parent_id = ?1`).bind(id),
    DB.prepare("DELETE FROM folders WHERE id = ?1").bind(id),
  ]);
  return c.body(null, 204);
});

app.get("/meetings", async (c) => {
  const folder = c.req.query("folder");
  return c.json(await listMeetings(c.env.DB, (c.req.query("q") ?? "").trim().slice(0, 200), folder === "none" ? null : folder));
});

const TYPES: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "video/mp4", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", webm: "audio/webm", flac: "audio/flac", aac: "audio/aac", mov: "video/quicktime" };
/** Files are served back from this origin, so only media types are ever stored. */
function mediaType(declared: unknown, filename: string) {
  if (typeof declared === "string" && /^(audio|video)\/[\w.+-]+(;\s*codecs=[\w.,"-]+)?$/.test(declared)) return declared;
  const type = TYPES[filename.split(".").pop()?.toLowerCase() ?? ""];
  if (!type) throw bad("Choose an audio or video file.");
  return type;
}

app.post("/meetings", async (c) => {
  const b = await json(c), filename = text(b.filename, "File name", 300), contentType = mediaType(b.contentType, filename);
  if (!isLanguage(b.language)) throw bad("Unknown language.");
  if (typeof b.size !== "number" || !Number.isInteger(b.size) || b.size <= 0) throw bad("The file is empty.");
  if (b.size > MAX_SIZE) throw bad("Files can be at most 4 GB.", 413);
  const id = crypto.randomUUID(), upload = await c.env.FILES.createMultipartUpload(audioKey(id), { httpMetadata: { contentType } });
  // A folder deleted during a long recording must not cost the recording, so it falls back to no folder.
  await c.env.DB.prepare("INSERT INTO meetings (id, filename, language, status, upload_id, content_type, size, created_at, folder_id) VALUES (?, ?, ?, 'uploading', ?, ?, ?, ?, (SELECT id FROM folders WHERE id = ?))")
    .bind(id, filename, b.language, upload.uploadId, contentType, b.size, Date.now(), typeof b.folderId === "string" ? b.folderId : null).run();
  return c.json({ id }, 201);
});

async function openUpload(env: Env, id: string) {
  const m = await env.DB.prepare("SELECT upload_id, size FROM meetings WHERE id = ? AND status = 'uploading'").bind(id).first<{ upload_id: string; size: number }>();
  if (!m) throw bad("This upload is not open.", 409);
  return { size: m.size, upload: env.FILES.resumeMultipartUpload(audioKey(id), m.upload_id) };
}
app.put("/meetings/:id/parts/:n", async (c) => {
  const n = Number(c.req.param("n")), length = Number(c.req.header("content-length"));
  if (!Number.isInteger(n) || n < 1 || !c.req.raw.body || !(length > 0 && length <= PART_SIZE)) throw bad("Bad upload part.");
  const { upload } = await openUpload(c.env, c.req.param("id"));
  return c.json<UploadedPart>(await upload.uploadPart(n, c.req.raw.body));
});
app.post("/meetings/:id/complete", async (c) => {
  const id = c.req.param("id"), { parts } = await json(c);
  // The browser repeats this call when a reply gets lost, and by then the work may have started.
  if (await c.env.DB.prepare("SELECT 1 FROM meetings WHERE id = ? AND status <> 'uploading'").bind(id).first()) return c.body(null, 202);
  const { upload, size } = await openUpload(c.env, id);
  const valid = Array.isArray(parts) && parts.every((p): p is UploadedPart => Number.isInteger(p?.partNumber) && typeof p?.etag === "string");
  if (!valid) throw bad("Bad list of parts.");
  // If an earlier attempt joined the parts and then lost its reply, the object is already there.
  const object = (await c.env.FILES.head(audioKey(id))) ?? (await upload.complete(parts));
  if (object.size !== size) throw bad("The upload is incomplete. Delete it and try again.");
  await startRun(c.env, id, "audio", "'uploading'");
  return c.body(null, 202);
});

/** Claims the meeting for a new run, then starts it. The claim fails if another run is working on it. */
async function startRun(env: Env, id: string, from: ProcessParams["from"], allowed: string, language: Language | null = null) {
  const run = crypto.randomUUID(), status = from === "audio" ? "transcribing" : "summarizing";
  const claim = await env.DB.prepare(`UPDATE meetings SET status = ?, error = NULL, run_id = ?, language = COALESCE(?, language) WHERE id = ? AND status IN (${allowed})`).bind(status, run, language, id).run();
  if (claim.meta.changes === 0) throw bad("This meeting is already being processed.", 409);
  try { await env.PROCESS.create({ id: run, params: { meetingId: id, from } }); }
  catch (e) {
    await env.DB.prepare("UPDATE meetings SET status = iif(EXISTS (SELECT 1 FROM segments WHERE meeting_id = meetings.id), 'ready', 'failed'), error = 'Processing could not start. Try again.' WHERE id = ? AND run_id = ?").bind(id, run).run();
    throw e;
  }
}
app.post("/meetings/:id/transcribe", async (c) => {
  const { language } = await json(c), id = c.req.param("id");
  if (!isLanguage(language)) throw bad("Unknown language.");
  await startRun(c.env, id, "audio", "'ready','failed'", language);
  return c.body(null, 202);
});
app.post("/meetings/:id/summarize", async (c) => {
  if (!c.env.OPENAI_API_KEY) throw bad("Set OPENAI_API_KEY on the server to generate minutes.", 503);
  await startRun(c.env, c.req.param("id"), "transcript", "'ready'");
  return c.body(null, 202);
});

app.get("/meetings/:id", async (c) => {
  const id = c.req.param("id"), m = await getMeeting(c.env.DB, id);
  if (!m) throw bad("This meeting does not exist.", 404);
  if (isWorking(m.status)) {
    // A run that died without reporting back would otherwise look busy forever.
    const row = await c.env.DB.prepare("SELECT run_id FROM meetings WHERE id = ?").bind(id).first<{ run_id: string }>();
    const state = row && (await c.env.PROCESS.get(row.run_id).then((i) => i.status()).catch(() => null));
    if (row && (state?.status === "errored" || state?.status === "terminated")) {
      const error = "Processing stopped unexpectedly. Try again.", status = m.segments.length ? "ready" : "failed";
      await c.env.DB.prepare("UPDATE meetings SET status = ?, error = ? WHERE id = ? AND run_id = ?").bind(status, error, id, row.run_id).run();
      return c.json({ ...m, status, error });
    }
  }
  return c.json(m);
});
app.patch("/meetings/:id", async (c) => {
  const b = await json(c), title = b.title === undefined ? null : text(b.title, "Title", 200), to = parent(b.folderId);
  if (to && !(await c.env.DB.prepare("SELECT 1 FROM folders WHERE id = ?").bind(to).first())) throw bad("That folder no longer exists.", 404);
  changedOne(await c.env.DB.prepare("UPDATE meetings SET title = COALESCE(?1, title), folder_id = iif(?2, ?3, folder_id) WHERE id = ?4").bind(title, Number(to !== undefined), to ?? null, c.req.param("id")).run());
  return c.body(null, 204);
});
app.put("/meetings/:id/speakers/:speaker", async (c) => {
  const name = text((await json(c)).name, "Name", 80), { id, speaker } = c.req.param();
  changedOne(await c.env.DB.prepare(
    "INSERT INTO speakers SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM segments WHERE meeting_id = ?1 AND speaker = ?2) ON CONFLICT DO UPDATE SET name = excluded.name").bind(id, speaker, name).run());
  return c.body(null, 204);
});
app.patch("/meetings/:id/segments/:idx", async (c) => {
  const b = await json(c), { id, idx } = c.req.param();
  const words = b.text === undefined ? null : text(b.text, "Text", 5000), speaker = b.speaker === undefined ? null : text(b.speaker, "Speaker", 80);
  changedOne(await c.env.DB.prepare("UPDATE segments SET text = COALESCE(?, text), speaker = COALESCE(?, speaker) WHERE meeting_id = ? AND idx = ?").bind(words, speaker, id, Number(idx)).run());
  return c.body(null, 204);
});
app.delete("/meetings/:id", async (c) => {
  const id = c.req.param("id"), { DB, FILES, PROCESS } = c.env;
  const m = await DB.prepare("SELECT status, run_id, upload_id FROM meetings WHERE id = ?").bind(id).first<{ status: Status; run_id: string | null; upload_id: string }>();
  if (!m) return c.body(null, 204);
  if (m.status === "uploading") await FILES.resumeMultipartUpload(audioKey(id), m.upload_id).abort().catch(() => undefined);
  if (m.run_id && isWorking(m.status)) await PROCESS.get(m.run_id).then((i) => i.terminate()).catch(() => undefined);
  // Files go first: if this stops halfway the meeting is still listed and can be deleted again.
  const { objects } = await FILES.list({ prefix: `${id}/` });
  if (objects.length) await FILES.delete(objects.map((o) => o.key));
  await DB.prepare("DELETE FROM meetings WHERE id = ?").bind(id).run();
  return c.body(null, 204);
});

app.get("/meetings/:id/audio", async (c) => {
  const key = audioKey(c.req.param("id")), stored = await c.env.FILES.head(key);
  if (!stored) throw bad("The recording is not in storage.", 404);
  const from = /^bytes=(\d+)-/.exec(c.req.header("range") ?? "")?.[1];
  if (from && Number(from) >= stored.size) return c.body(null, 416, { "content-range": `bytes */${stored.size}` });
  const object = await c.env.FILES.get(key, { range: c.req.raw.headers });
  if (!object) throw bad("The recording is not in storage.", 404);
  const headers = new Headers({ "accept-ranges": "bytes", etag: object.httpEtag, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" });
  object.writeHttpMetadata(headers);
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (!c.req.header("range") || !range) { headers.set("content-length", String(object.size)); return new Response(object.body, { headers }); }
  const offset = range.offset ?? object.size - (range.suffix ?? object.size), length = range.length ?? object.size - offset;
  headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
  headers.set("content-length", String(length));
  return new Response(object.body, { status: 206, headers });
});

export default app;
