import { meetingEdit, minutesEdit, segmentEdit, speakerEdit } from "../../shared/contracts/meetings";
import { input } from "../contracts";
import * as repo from "./repository";
import { saveMinutes, changeMeeting, editSegment, trashMeeting } from "./service";
import { speechCapabilities } from "../../shared/speech";

import { Hono } from "hono";
import { isWritten } from "../../shared/languages";
import { linkName, readLink } from "../../shared/links";
import { parseSummary } from "../../shared/minutes";

import { isLanguage } from "../../shared/meetings";
import { type Level } from "../../shared/library";
import { MAX_SIZE, PART_SIZE, type UploadedPart } from "../../shared/uploads";
import { oneMeeting, reach, type Reach } from "../access";
import { ownerOf } from "../auth";
import type { Copied } from "../../shared/events";
import { EXPORTS } from "../../shared/transcript";
import { getMeeting } from "./read";
import { audioKey } from "../db";
import { log } from "../events";
import { type App, bad, changedOne, fileName, json, sendRecording, text } from "../http";

import { hasAi } from "../ai";
import { endingOf, linkTitle, typeByName } from "../links";
import { notice, pickTemplate } from "../minutes";
import { backgroundFor } from "../projects";
import { notes } from "../notes";
import { liveAddress, speechEngine } from "../providers";

import { commitImport, recoverStoppedRun, startRun } from "./lifecycle";
import { translate } from "../words";
import { insertMeeting, joinParts, mediaType, openUpload, readTranscript } from "../ingest";

export type Record1 = { Bindings: Env; Variables: App["Variables"] & { reach: Reach; level: Level } };
export const meetings = new Hono<Record1>();

/** What someone who may only view a record can still send: comments, and word that they took a copy. */
const VIEWERS = /^\/api\/meetings\/[^/]+\/(comments(\/|$)|exports$)/;
// Everything about one record passes here first, so no route below can forget to check.
/** Requests that change what is in a record. Exporting, sharing and translating it do not. */
const CHANGES =
  /\/meetings\/[^/]+(\/(summary|summarize|transcribe|speakers|segments|lines|merge|bookmarks|highlights|comments|attachments)(\/.*)?)?$/;
meetings.use("/meetings/:id/*", async (c, next) => {
  const r = await reach(c.env.DB, c.var.user),
    m = await oneMeeting(c.env.DB, r, c.req.param("id"));
  if (!m || m.deletedAt) {
    if (c.req.method === "DELETE") return c.body(null, 204);
    throw bad("This meeting does not exist.", 404);
  }
  if (c.req.method !== "GET" && m.level < 2 && !VIEWERS.test(c.req.path))
    throw bad("You can view this record but not change it.", 403);
  c.set("reach", r);
  c.set("level", m.level);
  await next();
  if (c.req.method !== "GET" && c.res.ok && CHANGES.test(c.req.path)) await repo.touch(c.env.DB, m.id);
  return undefined;
});

meetings.post("/meetings", async (c) => {
  const b = await json(c),
    filename = text(b.filename, "File name", 300),
    contentType = mediaType(b.contentType, filename);
  if (!isLanguage(b.language)) throw bad("Unknown language.");
  if (typeof b.size !== "number" || !Number.isInteger(b.size) || b.size <= 0) throw bad("The file is empty.");
  if (b.size > MAX_SIZE) throw bad("Files can be at most 4 GB.", 413);
  const id = crypto.randomUUID(),
    upload = await c.env.FILES.createMultipartUpload(audioKey(id), { httpMetadata: { contentType } });
  await (
    await insertMeeting(c.env, c.var.user, {
      id,
      filename,
      language: b.language,
      contentType,
      size: b.size,
      folderId: b.folderId,
      uploadId: upload.uploadId,
      url: null,
      event: b.event,
    })
  ).run();
  return c.json({ id }, 201);
});
/** Where a browser can send sound while it records, to read along. */
meetings.post("/live", async (c) => {
  const { language } = await json(c);
  if (!isLanguage(language)) throw bad("Unknown language.");
  return c.json({
    url: await liveAddress(c.env, language).catch((e: Error) => {
      throw bad(e.message, 502);
    }),
  });
});
/** Makes a record from a link to a file or a video. The file is fetched in the background. */
meetings.post("/links", async (c) => {
  const b = await json(c),
    link = readLink(text(b.url, "Link", 2000)),
    id = crypto.randomUUID();
  if (!isLanguage(b.language)) throw bad("Unknown language.");
  if (!link)
    throw bad("This is not a link that can be opened. Paste the full address, starting with https://.");
  if (link.kind !== "file" && !speechCapabilities[speechEngine(c.env)].videoLinks)
    throw bad(
      "YouTube and TikTok links need an ElevenLabs API key on the server. Download the video and upload the file instead.",
      503,
    );
  await (
    await insertMeeting(c.env, c.var.user, {
      id,
      filename: (await linkTitle(link)) ?? linkName(link),
      language: b.language,
      contentType:
        link.kind === "file" ? (typeByName(new URL(link.url).pathname) ?? "video/link") : "video/link",
      size: 0,
      folderId: b.folderId,
      uploadId: "",
      url: link.url,
    })
  ).run();
  await startRun(c.env, c.var.user.id, id, "upload", { origin: new URL(c.req.url).origin });
  return c.json({ id }, 201);
});
meetings.put("/meetings/:id/parts/:n", async (c) => {
  const n = Number(c.req.param("n")),
    length = Number(c.req.header("content-length"));
  if (!Number.isInteger(n) || n < 1 || !c.req.raw.body || !(length > 0 && length <= PART_SIZE))
    throw bad("Bad upload part.");
  const { upload } = await openUpload(c.env, c.req.param("id"));
  return c.json<UploadedPart>(await upload.uploadPart(n, c.req.raw.body));
});
meetings.post("/meetings/:id/complete", async (c) => {
  const id = c.req.param("id"),
    { parts } = await json(c);
  // The browser repeats this call when a reply gets lost, and by then the work may have started.
  if (await repo.uploadCompleted(c.env.DB, id)) return c.body(null, 202);
  await joinParts(c.env, id, parts);
  await startRun(c.env, c.var.user.id, id, "upload", { origin: new URL(c.req.url).origin });
  return c.body(null, 202);
});

/** Finishes an upload with a transcript and minutes from another service, so nothing is transcribed or generated. */
meetings.post("/meetings/:id/import", async (c) => {
  const id = c.req.param("id"),
    b = await json(c),
    { DB } = c.env,
    title = text(b.title, "Title", 200);
  const { segments, speakers, translation } = readTranscript(b),
    summary = b.summary === null ? null : parseSummary(b.summary);
  if (b.summary !== null && !summary) throw bad("These are not valid minutes.");
  if (typeof b.duration !== "number" || !(b.duration > 0))
    throw bad("The duration must be a number of seconds.");
  if (
    typeof b.createdAt !== "number" ||
    !Number.isInteger(b.createdAt) ||
    b.createdAt <= 0 ||
    b.createdAt > Date.now()
  )
    throw bad("The date must be in the past.");
  // A reply can get lost, and by then the record is complete.
  if (await repo.alreadyImported(DB, id)) return c.body(null, 204);
  await joinParts(c.env, id, b.parts);
  await commitImport(DB, id, {
    segments,
    speakers,
    translation,
    summary,
    title,
    createdAt: b.createdAt,
    duration: b.duration,
  });
  return c.body(null, 204);
});
meetings.post("/meetings/:id/transcribe", async (c) => {
  const { language } = await json(c),
    id = c.req.param("id");
  if (!isLanguage(language)) throw bad("Unknown language.");
  if (!(await repo.hasRecording(c.env.DB, id))) throw bad("There is no recording.", 409);
  await startRun(c.env, c.var.user.id, id, "retry", { language, origin: new URL(c.req.url).origin });
  return c.body(null, 202);
});
meetings.post("/meetings/:id/summarize", async (c) => {
  if (await repo.needsTranscript(c.env.DB, c.req.param("id"))) throw bad("There is no transcript.", 409);
  if (!hasAi(c.env)) throw bad("Set OPENAI_API_KEY on the server to generate minutes.", 503);
  const b = await json(c),
    id = c.req.param("id"),
    { DB } = c.env;
  if (b.language !== undefined && b.language !== null && !isWritten(b.language))
    throw bad("Unknown language.");
  const template = b.template === undefined ? undefined : await pickTemplate(DB, c.var.user, b.template);
  await startRun(c.env, c.var.user.id, id, "summarize", {
    minutes: { template, language: b.language as string | null | undefined },
  });
  return c.body(null, 202);
});

meetings.get("/meetings/:id", async (c) => {
  const id = c.req.param("id"),
    m = await getMeeting(c.env.DB, c.var.reach, id);
  if (!m) throw bad("This meeting does not exist.", 404);
  // Reading your own records is nobody else's business.
  if (c.var.user.personal && m.ownerId !== c.var.user.id)
    await log(c.env.DB, c.var.user, { action: "view" }, { kind: "meeting", id });
  return c.json(await recoverStoppedRun(c.env, m));
});
meetings.patch(meetingEdit.path, async (c) => {
  await changeMeeting(c.env, c.var.reach, c.req.param("id"), await input(c, meetingEdit.input));
  return c.body(null, 204);
});
meetings.post("/meetings/:id/insights", async (c) => {
  if (!hasAi(c.env)) throw bad("Set OPENAI_API_KEY on the server to use AI features.", 503);
  const m = (await getMeeting(c.env.DB, c.var.reach, c.req.param("id")))!;
  if (!m.segments.length) throw bad("There is no transcript yet.", 409);
  const insights = await notice(
    c.env,
    { kind: "insights", user: ownerOf(c.var.user) },
    m,
    await backgroundFor(c.env.DB, c.var.reach, m.id),
  ).catch((e: Error) => {
    throw bad(e.message, 502);
  });
  await repo.saveInsights(c.env.DB, m.id, insights);
  return c.json(insights);
});
/** Saves minutes changed by hand, unless they changed on the server in the meantime. */
meetings.put(minutesEdit.path, async (c) =>
  c.json(await saveMinutes(c.env.DB, c.req.param("id"), await input(c, minutesEdit.input))),
);
meetings.put(speakerEdit.path, async (c) => {
  const { name } = await input(c, speakerEdit.input);
  const { id, speaker } = c.req.param();
  changedOne(await repo.updateSpeaker(c.env.DB, id, speaker, name));
  return c.body(null, 204);
});
meetings.patch(segmentEdit.path, async (c) => {
  const { id, idx } = c.req.param();
  await editSegment(c.env.DB, id, Number(idx), await input(c, segmentEdit.input));
  return c.body(null, 204);
});
/** Moves a record to the trash. An upload that never finished has nothing worth keeping. */
meetings.delete("/meetings/:id", async (c) => {
  await trashMeeting(c.env, c.var.user, c.req.param("id"));
  return c.body(null, 204);
});

/** The browser makes the file, so it tells us when it does. */
meetings.post("/meetings/:id/exports", async (c) => {
  const { format } = await json(c),
    id = c.req.param("id");
  if (
    typeof format !== "string" ||
    !(format === "copy" || format === "map" || Object.hasOwn(EXPORTS, format))
  )
    throw bad("Unknown format.");
  await log(c.env.DB, c.var.user, { action: "export", format: format as Copied }, { kind: "meeting", id });
  return c.body(null, 204);
});

/** Plays the recording, or with `?download` saves the file under the name of the record. */
meetings.get("/meetings/:id/audio", async (c) => {
  const id = c.req.param("id");
  if (await repo.noStoredAudio(c.env.DB, id)) throw bad("No recording.", 404);
  const res = await sendRecording(c.env, audioKey(id), c.req.raw.headers);
  if (c.req.query("download") === undefined || !res.ok) return res;
  const m = (await oneMeeting<{ filename: string }>(c.env.DB, c.var.reach, id, ", m.filename"))!,
    ending = `.${endingOf(m.filename, res.headers.get("content-type") ?? "")}`;
  const name = m.name.toLowerCase().endsWith(ending) ? m.name.slice(0, -ending.length) : m.name;
  res.headers.set(
    "content-disposition",
    `attachment; ${fileName(`${name.replace(/[/\\:*?"<>|]/g, "-")}${ending}`)}`,
  );
  res.headers.set("cache-control", "no-store");
  await log(c.env.DB, c.var.user, { action: "export", format: "media" }, { kind: "meeting", id });
  return res;
});
meetings.route("/", notes).route("/", translate);
