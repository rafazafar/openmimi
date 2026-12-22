import { type Context, Hono } from "hono";
import { isWritten } from "../shared/languages";
import { linkName, readLink } from "../shared/links";
import { parseSummary } from "../shared/minutes";
import { MAX_LINE } from "../shared/notes";
import { isLanguage, isWorking, type Language, type Level, MAX_SIZE, PART_SIZE, type UploadedPart } from "../shared/types";
import { folderLevel, oneMeeting, reach, type Reach } from "./access";
import { ownerOf } from "./auth";
import { audioKey, getMeeting } from "./db";
import { type App, bad, changedOne, json, text } from "./http";
import { checkOpening, deleteForever, needFolder, parent } from "./library";
import { linkTitle, typeByName } from "./links";
import { notice, pickTemplate } from "./minutes";
import { notes, settleHighlights } from "./notes";
import type { ProcessParams } from "./process";
import { liveAddress } from "./providers";
import { dropTranslated, translate } from "./words";
import { getWorkspace } from "./workspace";

export type Record1 = { Bindings: Env; Variables: App["Variables"] & { reach: Reach; level: Level } };
export const meetings = new Hono<Record1>();

const COMMENTS = /^\/api\/meetings\/[^/]+\/comments(\/|$)/;
// Everything about one record passes here first, so no route below can forget to check.
meetings.use("/meetings/:id/*", async (c, next) => {
  const r = await reach(c.env.DB, c.var.user), m = await oneMeeting(c.env.DB, r, c.req.param("id"));
  if (!m || m.deletedAt) {
    if (c.req.method === "DELETE") return c.body(null, 204);
    throw bad("This meeting does not exist.", 404);
  }
  if (c.req.method !== "GET" && m.level < 2 && !COMMENTS.test(c.req.path)) throw bad("You can view this record but not change it.", 403);
  c.set("reach", r); c.set("level", m.level);
  await next();
});

/** Files are served back from this origin, so only media types are ever stored. */
function mediaType(declared: unknown, filename: string) {
  if (typeof declared === "string" && /^(audio|video)\/[\w.+-]+(;\s*codecs=[\w.,"-]+)?$/.test(declared)) return declared;
  const type = typeByName(filename);
  if (!type) throw bad("Choose an audio or video file.");
  return type;
}

meetings.post("/meetings", async (c) => {
  const b = await json(c), filename = text(b.filename, "File name", 300), contentType = mediaType(b.contentType, filename);
  if (!isLanguage(b.language)) throw bad("Unknown language.");
  if (typeof b.size !== "number" || !Number.isInteger(b.size) || b.size <= 0) throw bad("The file is empty.");
  if (b.size > MAX_SIZE) throw bad("Files can be at most 4 GB.", 413);
  const id = crypto.randomUUID(), upload = await c.env.FILES.createMultipartUpload(audioKey(id), { httpMetadata: { contentType } });
  await insert(c, { id, filename, language: b.language, contentType, size: b.size, folderId: b.folderId, uploadId: upload.uploadId, url: null });
  return c.json({ id }, 201);
});
/** Where a browser can send sound while it records, to read along. */
meetings.post("/live", async (c) => {
  const { language } = await json(c);
  if (!isLanguage(language)) throw bad("Unknown language.");
  return c.json({ url: await liveAddress(c.env, language).catch((e: Error) => { throw bad(e.message, 502); }) });
});
/** Makes a record from a link to a file or a video. The file is fetched in the background. */
meetings.post("/links", async (c) => {
  const b = await json(c), link = readLink(text(b.url, "Link", 2000)), id = crypto.randomUUID();
  if (!isLanguage(b.language)) throw bad("Unknown language.");
  if (!link) throw bad("This is not a link that can be opened. Paste the full address, starting with https://.");
  await insert(c, { id, filename: (await linkTitle(link)) ?? linkName(link), language: b.language, contentType: link.kind === "file" ? typeByName(new URL(link.url).pathname) ?? "video/link" : "video/link", size: 0, folderId: b.folderId, uploadId: "", url: link.url });
  await startRun(c.env, id, "audio", "'uploading'");
  return c.json({ id }, 201);
});
type New = { id: string; filename: string; language: Language; contentType: string; size: number; folderId: unknown; uploadId: string; url: string | null };
async function insert(c: Context<Record1>, m: New) {
  // A folder deleted or closed during a long recording must not cost the recording, so it falls back to no folder.
  const { DB } = c.env, r = await reach(DB, c.var.user), folder = typeof m.folderId === "string" && folderLevel(r, m.folderId) === 2 ? m.folderId : null, owner = ownerOf(c.var.user);
  // It may have been a private one, so then only its owner can open the recording.
  const hidden = owner !== null && ((m.folderId && !folder) || (await getWorkspace(DB)).newRecords === "private");
  await DB.prepare("INSERT INTO meetings (id, filename, language, status, upload_id, content_type, size, created_at, folder_id, owner_id, everyone, minutes_language, source_url) VALUES (?, ?, ?, 'uploading', ?, ?, ?, ?, (SELECT id FROM folders WHERE id = ?), ?, ?, ?, ?)")
    .bind(m.id, m.filename, m.language, m.uploadId, m.contentType, m.size, Date.now(), folder, owner, hidden ? 0 : 2, c.var.user.settings.minutesLanguage ?? null, m.url).run();
}

async function openUpload(env: Env, id: string) {
  const m = await env.DB.prepare("SELECT upload_id, size FROM meetings WHERE id = ? AND status = 'uploading'").bind(id).first<{ upload_id: string; size: number }>();
  if (!m) throw bad("This upload is not open.", 409);
  return { size: m.size, upload: env.FILES.resumeMultipartUpload(audioKey(id), m.upload_id) };
}
meetings.put("/meetings/:id/parts/:n", async (c) => {
  const n = Number(c.req.param("n")), length = Number(c.req.header("content-length"));
  if (!Number.isInteger(n) || n < 1 || !c.req.raw.body || !(length > 0 && length <= PART_SIZE)) throw bad("Bad upload part.");
  const { upload } = await openUpload(c.env, c.req.param("id"));
  return c.json<UploadedPart>(await upload.uploadPart(n, c.req.raw.body));
});
meetings.post("/meetings/:id/complete", async (c) => {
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
meetings.post("/meetings/:id/transcribe", async (c) => {
  const { language } = await json(c), id = c.req.param("id");
  if (!isLanguage(language)) throw bad("Unknown language.");
  await startRun(c.env, id, "audio", "'ready','failed'", language);
  return c.body(null, 202);
});
meetings.post("/meetings/:id/summarize", async (c) => {
  if (!c.env.OPENAI_API_KEY) throw bad("Set OPENAI_API_KEY on the server to generate minutes.", 503);
  const b = await json(c), id = c.req.param("id"), { DB } = c.env;
  // Left out, both stay as they were for this record.
  if (b.template !== undefined) await DB.prepare("UPDATE meetings SET template = ? WHERE id = ? AND status = 'ready'").bind(await pickTemplate(DB, c.var.user, b.template), id).run();
  if (b.language !== undefined) { if (b.language !== null && !isWritten(b.language)) throw bad("Unknown language."); await DB.prepare("UPDATE meetings SET minutes_language = ? WHERE id = ? AND status = 'ready'").bind(b.language, id).run(); }
  await startRun(c.env, id, "transcript", "'ready'");
  return c.body(null, 202);
});

meetings.get("/meetings/:id", async (c) => {
  const id = c.req.param("id"), m = await getMeeting(c.env.DB, c.var.reach, id);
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
meetings.patch("/meetings/:id", async (c) => {
  const b = await json(c), title = b.title === undefined ? null : text(b.title, "Title", 200), to = parent(b.folderId);
  if (to) needFolder(c.var.reach, to, 2);
  if (to !== undefined) checkOpening(c.var.reach, (await c.env.DB.prepare("SELECT owner_id AS ownerId, everyone, folder_id AS \"from\" FROM meetings WHERE id = ?").bind(c.req.param("id")).first<{ ownerId: string | null; everyone: number; from: string | null }>())!, to);
  changedOne(await c.env.DB.prepare("UPDATE meetings SET title = COALESCE(?1, title), folder_id = iif(?2, ?3, folder_id) WHERE id = ?4").bind(title, Number(to !== undefined), to ?? null, c.req.param("id")).run());
  return c.body(null, 204);
});
meetings.post("/meetings/:id/insights", async (c) => {
  if (!c.env.OPENAI_API_KEY) throw bad("Set OPENAI_API_KEY on the server to use AI features.", 503);
  const m = (await getMeeting(c.env.DB, c.var.reach, c.req.param("id")))!;
  if (!m.segments.length) throw bad("There is no transcript yet.", 409);
  const insights = await notice(c.env, { kind: "insights", user: ownerOf(c.var.user) }, m).catch((e: Error) => { throw bad(e.message, 502); });
  await c.env.DB.prepare("UPDATE meetings SET insights = ? WHERE id = ?").bind(JSON.stringify(insights), m.id).run();
  return c.json(insights);
});
/** Saves minutes changed by hand, unless they changed on the server in the meantime. */
meetings.put("/meetings/:id/summary", async (c) => {
  const b = await json(c), summary = parseSummary(b.summary);
  if (!summary || !Number.isInteger(b.rev)) throw bad("These are not valid minutes.");
  const row = await c.env.DB.prepare("UPDATE meetings SET summary = ?, summary_rev = summary_rev + 1, summary_edited = 1 WHERE id = ? AND summary_rev = ? AND status = 'ready' RETURNING summary_rev AS rev").bind(JSON.stringify(summary), c.req.param("id"), b.rev).first<{ rev: number }>();
  if (!row) throw bad("The minutes were changed elsewhere in the meantime. Reload the page to see the latest version.", 409);
  return c.json(row);
});
meetings.put("/meetings/:id/speakers/:speaker", async (c) => {
  const name = text((await json(c)).name, "Name", 80), { id, speaker } = c.req.param();
  changedOne(await c.env.DB.prepare(
    "INSERT INTO speakers SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM segments WHERE meeting_id = ?1 AND speaker = ?2) ON CONFLICT DO UPDATE SET name = excluded.name").bind(id, speaker, name).run());
  return c.body(null, 204);
});
meetings.patch("/meetings/:id/segments/:idx", async (c) => {
  const b = await json(c), { id, idx } = c.req.param();
  const words = b.text === undefined ? null : text(b.text, "Text", MAX_LINE), speaker = b.speaker === undefined ? null : text(b.speaker, "Speaker", 80);
  const old = await c.env.DB.prepare("SELECT text FROM segments WHERE meeting_id = ? AND idx = ?").bind(id, Number(idx)).first<string>("text");
  changedOne(await c.env.DB.prepare("UPDATE segments SET text = COALESCE(?, text), speaker = COALESCE(?, speaker) WHERE meeting_id = ? AND idx = ?").bind(words, speaker, id, Number(idx)).run());
  if (words !== null && words !== old) { await settleHighlights(c.env.DB, id); await dropTranslated(c.env.DB, id, [Number(idx)]).run(); }
  return c.body(null, 204);
});
/** Moves a record to the trash. An upload that never finished has nothing worth keeping. */
meetings.delete("/meetings/:id", async (c) => {
  const id = c.req.param("id"), kept = await c.env.DB.prepare("UPDATE meetings SET deleted_at = ? WHERE id = ? AND status <> 'uploading'").bind(Date.now(), id).run();
  if (!kept.meta.changes) await deleteForever(c.env, id);
  return c.body(null, 204);
});

meetings.get("/meetings/:id/audio", async (c) => {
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
meetings.route("/", notes).route("/", translate);
