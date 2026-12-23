import { readMinutes, writeMinutes } from "./savedMinutes";
import { type Context, Hono } from "hono";
import { isWritten, type Written } from "../shared/languages";
import { linkName, readLink } from "../shared/links";
import { parseSummary } from "../shared/minutes";
import { MAX_LINE } from "../shared/notes";
import { isLanguage, isWorking, type Language, type Level, MAX_SIZE, PART_SIZE, type Segment, type UploadedPart } from "../shared/types";
import { folderLevel, oneMeeting, reach, type Reach } from "./access";
import { ownerOf } from "./auth";
import { eventOf } from "./calendar";
import type { Copied } from "../shared/events";
import { EXPORTS } from "../shared/transcript";
import { audioKey, getMeeting } from "./db";
import { log } from "./events";
import { type App, bad, changedOne, fileName, json, sendRecording, text } from "./http";
import { checkOpening, deleteForever, needFolder, parent } from "./library";
import { hasAi } from "./ai";
import { endingOf, linkTitle, typeByName } from "./links";
import { notice, pickTemplate } from "./minutes";
import { backgroundFor } from "./projects";
import { notes, settleHighlights } from "./notes";
import { liveAddress, speechEngine } from "./providers";
import { applyFolderRules } from "./rules";
import { startRun } from "./steps";
import { dropTranslated, translate } from "./words";
import { getWorkspace } from "./workspace";

export type Record1 = { Bindings: Env; Variables: App["Variables"] & { reach: Reach; level: Level } };
export const meetings = new Hono<Record1>();

/** What someone who may only view a record can still send: comments, and word that they took a copy. */
const VIEWERS = /^\/api\/meetings\/[^/]+\/(comments(\/|$)|exports$)/;
// Everything about one record passes here first, so no route below can forget to check.
/** Requests that change what is in a record. Exporting, sharing and translating it do not. */
const CHANGES = /\/meetings\/[^/]+(\/(summary|summarize|transcribe|speakers|segments|lines|merge|bookmarks|highlights|comments|attachments)(\/.*)?)?$/;
meetings.use("/meetings/:id/*", async (c, next) => {
  const r = await reach(c.env.DB, c.var.user), m = await oneMeeting(c.env.DB, r, c.req.param("id"));
  if (!m || m.deletedAt) {
    if (c.req.method === "DELETE") return c.body(null, 204);
    throw bad("This meeting does not exist.", 404);
  }
  if (c.req.method !== "GET" && m.level < 2 && !VIEWERS.test(c.req.path)) throw bad("You can view this record but not change it.", 403);
  c.set("reach", r); c.set("level", m.level);
  await next();
  if (c.req.method !== "GET" && c.res.ok && CHANGES.test(c.req.path)) await c.env.DB.prepare("UPDATE meetings SET updated_at = ? WHERE id = ?").bind(Date.now(), m.id).run();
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
  await insert(c, { id, filename, language: b.language, contentType, size: b.size, folderId: b.folderId, uploadId: upload.uploadId, url: null, event: b.event });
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
  if (link.kind !== "file" && speechEngine(c.env) !== "elevenlabs") throw bad("YouTube and TikTok links need an ElevenLabs API key on the server. Download the video and upload the file instead.", 503);
  await insert(c, { id, filename: (await linkTitle(link)) ?? linkName(link), language: b.language, contentType: link.kind === "file" ? typeByName(new URL(link.url).pathname) ?? "video/link" : "video/link", size: 0, folderId: b.folderId, uploadId: "", url: link.url });
  await startRun(c.env, c.var.user.id, id, "audio", "'uploading'", { origin: new URL(c.req.url).origin });
  return c.json({ id }, 201);
});
type New = { id: string; filename: string; language: Language; contentType: string; size: number; folderId: unknown; uploadId: string; url: string | null; event?: unknown };
async function insert(c: Context<Record1>, m: New) {
  // A folder deleted or closed during a long recording must not cost the recording, so it falls back to no folder.
  const { DB } = c.env, r = await reach(DB, c.var.user), folder = typeof m.folderId === "string" && folderLevel(r, m.folderId) === 2 ? m.folderId : null, owner = ownerOf(c.var.user), event = owner === null ? null : eventOf(m.event);
  // It may have been a private one, so then only its owner can open the recording.
  const hidden = owner !== null && ((m.folderId && !folder) || (await getWorkspace(DB)).newRecords === "private");
  await DB.prepare("INSERT INTO meetings (id, filename, language, status, upload_id, content_type, size, created_at, folder_id, owner_id, everyone, minutes_language, source_url, event_id, title) VALUES (?, ?, ?, 'uploading', ?, ?, ?, ?, (SELECT id FROM folders WHERE id = ?), ?, ?, ?, ?, ?, ?)")
    .bind(m.id, m.filename, m.language, m.uploadId, m.contentType, m.size, Date.now(), folder, owner, hidden ? 0 : 2, c.var.user.settings.minutesLanguage ?? null, m.url, event?.id ?? null, event?.title ?? null).run();
}

async function openUpload(env: Env, id: string) {
  const m = await env.DB.prepare("SELECT upload_id, size FROM meetings WHERE id = ? AND status = 'uploading'").bind(id).first<{ upload_id: string; size: number }>();
  if (!m) throw bad("This upload is not open.", 409);
  return { size: m.size, upload: env.FILES.resumeMultipartUpload(audioKey(id), m.upload_id) };
}
async function joinParts(env: Env, id: string, parts: unknown) {
  const { upload, size } = await openUpload(env, id);
  const valid = Array.isArray(parts) && parts.every((p): p is UploadedPart => Number.isInteger(p?.partNumber) && typeof p?.etag === "string");
  if (!valid) throw bad("Bad list of parts.");
  // If an earlier attempt joined the parts and then lost its reply, the object is already there.
  const object = (await env.FILES.head(audioKey(id))) ?? (await upload.complete(parts));
  if (object.size !== size) throw bad("The upload is incomplete. Delete it and try again.");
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
  await joinParts(c.env, id, parts);
  await startRun(c.env, c.var.user.id, id, "audio", "'uploading'", { origin: new URL(c.req.url).origin });
  return c.body(null, 202);
});

/** Finishes an upload with a transcript and minutes from another service, so nothing is transcribed or generated. */
meetings.post("/meetings/:id/import", async (c) => {
  const id = c.req.param("id"), b = await json(c), { DB } = c.env, title = text(b.title, "Title", 200);
  const { segments, speakers, translation } = readTranscript(b), summary = b.summary === null ? null : parseSummary(b.summary);
  if (b.summary !== null && !summary) throw bad("These are not valid minutes.");
  if (typeof b.duration !== "number" || !(b.duration > 0)) throw bad("The duration must be a number of seconds.");
  if (typeof b.createdAt !== "number" || !Number.isInteger(b.createdAt) || b.createdAt <= 0 || b.createdAt > Date.now()) throw bad("The date must be in the past.");
  // A reply can get lost, and by then the record is complete.
  if (await DB.prepare("SELECT 1 FROM meetings WHERE id = ? AND status = 'ready'").bind(id).first()) return c.body(null, 204);
  await joinParts(c.env, id, b.parts);
  const open = "EXISTS (SELECT 1 FROM meetings WHERE id = ?1 AND status = 'uploading')";
  await DB.batch([
    DB.prepare(`INSERT INTO segments SELECT ?1, value->>'idx', value->>'speaker', value->>'start', value->>'end', value->>'text' FROM json_each(?2) WHERE ${open}`).bind(id, JSON.stringify(segments)),
    DB.prepare(`INSERT INTO speakers SELECT ?1, key, value FROM json_each(?2) WHERE ${open}`).bind(id, JSON.stringify(speakers)),
    ...(translation ? [
      DB.prepare(`INSERT INTO translations SELECT ?1, ?2, 'ready', NULL, 'import', ?3 WHERE ${open}`).bind(id, translation.language, Date.now()),
      DB.prepare(`INSERT INTO translated SELECT ?1, ?2, key, value FROM json_each(?3) WHERE value <> '' AND ${open}`).bind(id, translation.language, JSON.stringify(translation.lines)),
    ] : []),
    // Rules for new records would sort or even remove what somebody already sorted, so they count as done.
    DB.prepare("UPDATE meetings SET status = 'ready', upload_id = NULL, automated = 1, title = ?2, duration = ?3, created_at = ?4, summary = ?5, summary_rev = summary_rev + 1 WHERE id = ?1 AND status = 'uploading'").bind(id, title, b.duration, b.createdAt, summary && JSON.stringify(summary)),
  ]);
  return c.body(null, 204);
});
/** Lines are numbered here. Speakers without a name keep their number. */
function readTranscript(b: Record<string, unknown>) {
  const time = (v: unknown): v is number => typeof v === "number" && v >= 0, lines = b.segments, names = b.speakers;
  if (!Array.isArray(lines) || lines.length > 20000) throw bad("Bad transcript.");
  const segments = lines.map((l: Partial<Segment> | null, idx): Segment => {
    if (!l || !time(l.start) || !time(l.end) || l.end < l.start) throw bad(`Line ${idx + 1} has no valid time.`);
    return { idx, start: l.start, end: l.end, speaker: text(l.speaker, "Speaker", 80), text: text(l.text, "Text", MAX_LINE) };
  });
  if (typeof names !== "object" || names === null || Array.isArray(names)) throw bad("Bad list of speakers.");
  const t = b.translation as { language?: unknown; lines?: unknown } | null | undefined;
  // One text for each line. An empty one is not translated yet.
  const translation = t ? { language: t.language, lines: t.lines } : null;
  if (translation && !(isWritten(translation.language) && Array.isArray(translation.lines) && translation.lines.length === segments.length && translation.lines.every((l) => typeof l === "string" && l.length <= MAX_LINE))) throw bad("Bad translation.");
  return { segments, translation: translation as { language: Written; lines: string[] } | null, speakers: Object.fromEntries(Object.entries(names).map(([k, v]) => [k, text(v, "Name", 80)])) };
}

meetings.post("/meetings/:id/transcribe", async (c) => {
  const { language } = await json(c), id = c.req.param("id");
  if (!isLanguage(language)) throw bad("Unknown language.");
  await startRun(c.env, c.var.user.id, id, "audio", "'ready','failed'", { language, origin: new URL(c.req.url).origin });
  return c.body(null, 202);
});
meetings.post("/meetings/:id/summarize", async (c) => {
  if (!hasAi(c.env)) throw bad("Set OPENAI_API_KEY on the server to generate minutes.", 503);
  const b = await json(c), id = c.req.param("id"), { DB } = c.env;
  if (b.language !== undefined && b.language !== null && !isWritten(b.language)) throw bad("Unknown language.");
  const template = b.template === undefined ? undefined : await pickTemplate(DB, c.var.user, b.template);
  await startRun(c.env, c.var.user.id, id, "transcript", "'ready'", { minutes: { template, language: b.language as string | null | undefined } });
  return c.body(null, 202);
});

meetings.get("/meetings/:id", async (c) => {
  const id = c.req.param("id"), m = await getMeeting(c.env.DB, c.var.reach, id);
  if (!m) throw bad("This meeting does not exist.", 404);
  // Reading your own records is nobody else's business.
  if (c.var.user.personal && m.ownerId !== c.var.user.id) await log(c.env.DB, c.var.user, { action: "view" }, { kind: "meeting", id });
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
  const was = to === undefined ? null : (await c.env.DB.prepare("SELECT owner_id AS ownerId, everyone, folder_id AS \"from\" FROM meetings WHERE id = ?").bind(c.req.param("id")).first<{ ownerId: string | null; everyone: number; from: string | null }>())!;
  if (was) checkOpening(c.var.reach, was, to!);
  changedOne(await c.env.DB.prepare("UPDATE meetings SET title = COALESCE(?1, title), folder_id = iif(?2, ?3, folder_id) WHERE id = ?4").bind(title, Number(to !== undefined), to ?? null, c.req.param("id")).run());
  // The record has moved either way, so a rule that fails is only logged.
  if (to && was!.from !== to) await applyFolderRules(c.env, c.req.param("id")).catch((e) => console.error("Automations failed", c.req.param("id"), e));
  return c.body(null, 204);
});
meetings.post("/meetings/:id/insights", async (c) => {
  if (!hasAi(c.env)) throw bad("Set OPENAI_API_KEY on the server to use AI features.", 503);
  const m = (await getMeeting(c.env.DB, c.var.reach, c.req.param("id")))!;
  if (!m.segments.length) throw bad("There is no transcript yet.", 409);
  const insights = await notice(c.env, { kind: "insights", user: ownerOf(c.var.user) }, m, await backgroundFor(c.env.DB, c.var.reach, m.id)).catch((e: Error) => { throw bad(e.message, 502); });
  await c.env.DB.prepare("UPDATE meetings SET insights = ? WHERE id = ?").bind(JSON.stringify(insights), m.id).run();
  return c.json(insights);
});
/** Saves minutes changed by hand, unless they changed on the server in the meantime. */
meetings.put("/meetings/:id/summary", async (c) => {
  const b = await json(c), summary = parseSummary(b.summary);
  if (!summary || !Number.isInteger(b.rev)) throw bad("These are not valid minutes.");
  const id = c.req.param("id"), m = await readMinutes(c.env.DB, id);
  if (b.language !== undefined && b.language !== null && !isWritten(b.language)) throw bad("Unknown language.");
  const key = (b.language === undefined ? m?.minutesLanguage : b.language) as string | null;
  if (!m || m.rev !== b.rev || (key !== m.minutesLanguage && !Object.hasOwn(m.versions, key ?? ""))) throw bad("Reload the latest minutes.", 409);
  const row = await writeMinutes(c.env.DB, id, m, key ?? "", summary);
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
  if (kept.meta.changes) await log(c.env.DB, c.var.user, { action: "trash" }, { kind: "meeting", id }); else await deleteForever(c.env, id);
  return c.body(null, 204);
});

/** The browser makes the file, so it tells us when it does. */
meetings.post("/meetings/:id/exports", async (c) => {
  const { format } = await json(c), id = c.req.param("id");
  if (typeof format !== "string" || !(format === "copy" || format === "map" || Object.hasOwn(EXPORTS, format))) throw bad("Unknown format.");
  await log(c.env.DB, c.var.user, { action: "export", format: format as Copied }, { kind: "meeting", id });
  return c.body(null, 204);
});

/** Plays the recording, or with `?download` saves the file under the name of the record. */
meetings.get("/meetings/:id/audio", async (c) => {
  const id = c.req.param("id"), res = await sendRecording(c.env, audioKey(id), c.req.raw.headers);
  if (c.req.query("download") === undefined || !res.ok) return res;
  const m = (await oneMeeting<{ filename: string }>(c.env.DB, c.var.reach, id, ", m.filename"))!, ending = `.${endingOf(m.filename, res.headers.get("content-type") ?? "")}`;
  const name = m.name.toLowerCase().endsWith(ending) ? m.name.slice(0, -ending.length) : m.name;
  res.headers.set("content-disposition", `attachment; ${fileName(`${name.replace(/[/\\:*?"<>|]/g, "-")}${ending}`)}`);
  res.headers.set("cache-control", "no-store");
  await log(c.env.DB, c.var.user, { action: "export", format: "media" }, { kind: "meeting", id });
  return res;
});
meetings.route("/", notes).route("/", translate);
