import { isWritten, type Written } from "../shared/languages";
import { MAX_LINE } from "../shared/notes";
import { bytes, VALUE_LIMIT } from "../shared/recorders/normalize";
import type { Language, Segment } from "../shared/meetings";
import { isPart } from "../shared/uploads";
import { folderLevel, reach } from "./access";
import { ownerOf, type User } from "./auth";
import { eventOf } from "./calendar";
import { audioKey } from "./db";
import { bad, text } from "./http";
import { typeByName } from "./links";
import { getWorkspace } from "./workspace";

/** Files are served back from this origin, so only media types are ever stored. */
export function mediaType(declared: unknown, filename: string) {
  if (typeof declared === "string" && /^(audio|video)\/[\w.+-]+(;\s*codecs=[\w.,"-]+)?$/.test(declared))
    return declared;
  const type = typeByName(filename);
  if (!type) throw bad("Choose an audio or video file.");
  return type;
}

type New = {
  id: string;
  filename: string;
  language: Language;
  contentType: string;
  size: number;
  folderId: unknown;
  uploadId: string | null;
  url: string | null;
  event?: unknown;
};
export async function insertMeeting(
  env: Env,
  user: User,
  m: New,
  recorder?: { claim: string; title: string; createdAt: number },
) {
  // A folder deleted or closed during a long recording must not cost the recording, so it falls back to no folder.
  const { DB } = env,
    r = await reach(DB, user),
    folder = typeof m.folderId === "string" && folderLevel(r, m.folderId) === 2 ? m.folderId : null,
    owner = ownerOf(user),
    event = owner === null ? null : eventOf(m.event);
  // It may have been a private one, so then only its owner can open the recording.
  if (recorder && m.folderId != null && !folder) throw bad("Cannot import into this folder.", 403);
  const hidden =
    owner !== null && ((m.folderId && !folder) || (await getWorkspace(DB)).newRecords === "private");
  const guard = recorder
    ? " WHERE EXISTS (SELECT 1 FROM recorder_items WHERE claim_id = ? AND state = 'reserved')"
    : "";
  return DB.prepare(
    `INSERT INTO meetings (id, filename, language, status, upload_id, content_type, size, created_at, folder_id, owner_id, everyone, minutes_language, source_url, event_id, title, restored_at)
    SELECT ?, ?, ?, 'uploading', ?, ?, ?, ?, ${recorder ? "?" : "(SELECT id FROM folders WHERE id = ?)"}, ?, ?, ?, ?, ?, ?, ?${guard}`,
  ).bind(
    m.id,
    m.filename,
    m.language,
    m.uploadId,
    m.contentType,
    m.size,
    recorder?.createdAt ?? Date.now(),
    folder,
    owner,
    hidden ? 0 : 2,
    user.settings.minutesLanguage ?? null,
    m.url,
    event?.id ?? null,
    recorder?.title ?? event?.title ?? null,
    recorder ? Date.now() : null,
    ...(recorder ? [recorder.claim] : []),
  );
}

export async function openUpload(env: Env, id: string) {
  const m = await env.DB.prepare(
    "SELECT upload_id, size FROM meetings WHERE id = ? AND status = 'uploading' AND upload_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id = meetings.id)",
  )
    .bind(id)
    .first<{ upload_id: string; size: number }>();
  if (!m) throw bad("This upload is not open.", 409);
  return { size: m.size, upload: env.FILES.resumeMultipartUpload(audioKey(id), m.upload_id) };
}
export async function joinParts(env: Env, id: string, parts: unknown) {
  const { upload, size } = await openUpload(env, id);
  return completeUpload(env, id, upload, size, parts);
}
export async function completeUpload(
  env: Env,
  id: string,
  upload: R2MultipartUpload,
  size: number,
  parts: unknown,
  claim?: string,
) {
  const valid = Array.isArray(parts) && parts.every((p, i) => isPart(p, i + 1));
  if (!valid) throw bad("Bad list of parts.");
  // If an earlier attempt joined the parts and then lost its reply, the object is already there.
  const key = audioKey(id);
  let object = await env.FILES.head(key);
  if (!object) {
    const completed = await upload.complete(parts);
    // Production R2 can omit custom metadata from complete(). Verify the stored
    // object before committing a recorder upload, even on the first attempt.
    object = claim ? await env.FILES.head(key) : completed;
  }
  if (claim && object?.customMetadata?.claim !== claim) throw bad("Mismatched upload.", 409);
  if (object?.size !== size) throw bad("The upload is incomplete. Delete it and try again.");
}
/** Lines are numbered here. Speakers without a name keep their number. */
export function readTranscript(b: Record<string, unknown>) {
  const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0,
    lines = b.segments,
    names = b.speakers;
  if (!Array.isArray(lines) || lines.length > 20000) throw bad("Bad transcript.");
  const segments = lines.map((l: Partial<Segment> | null, idx): Segment => {
    if (!l || !time(l.start) || !time(l.end) || l.end < l.start)
      throw bad(`Line ${idx + 1} has no valid time.`);
    return {
      idx,
      start: l.start,
      end: l.end,
      speaker: text(l.speaker, "Speaker", 80),
      text: text(l.text, "Text", MAX_LINE),
    };
  });
  if (typeof names !== "object" || names === null || Array.isArray(names)) throw bad("Bad list of speakers.");
  const t = b.translation as { language?: unknown; lines?: unknown } | null | undefined;
  // One text for each line. An empty one is not translated yet.
  const translation = t ? { language: t.language, lines: t.lines } : null;
  if (
    translation &&
    !(
      isWritten(translation.language) &&
      Array.isArray(translation.lines) &&
      translation.lines.length === segments.length &&
      translation.lines.every((l) => typeof l === "string" && l.length <= MAX_LINE)
    )
  )
    throw bad("Bad translation.");
  return {
    segments,
    translation: translation as { language: Written; lines: string[] } | null,
    speakers: Object.fromEntries(Object.entries(names).map(([k, v]) => [k, text(v, "Name", 80)])),
  };
}

export function batches<T>(values: T[]) {
  const out: { offset: number; json: string }[] = [];
  let offset = 0,
    size = 2;
  for (const [i, value] of values.entries()) {
    const length = bytes(value) + 1;
    if (size + length > VALUE_LIMIT) {
      out.push({ offset, json: JSON.stringify(values.slice(offset, i)) });
      size = 2;
      offset = i;
    }
    size += length;
  }
  if (offset < values.length) out.push({ offset, json: JSON.stringify(values.slice(offset)) });
  return out;
}
