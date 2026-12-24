import { normalizeRecording } from "../../shared/recorders/normalize";
import type { IngestResult, Manifest } from "../../shared/recorders/types";
import { PART_SIZE } from "../../shared/types";
import { folderLevel, reach } from "../access";
import { ownerOf, type User } from "../auth";
import { audioKey } from "../db";
import { bad } from "../http";
import { batches, completeUpload, importStatements, insertMeeting } from "../ingest";
import { startRun } from "../steps";
import { finishAttachment } from "./attach";
import type { Source } from "./config";
import { accessible, digest, fingerprint, identity, type Reservation } from "./store";

const day = 86400000;
type Item = { meeting_id: string | null; state: string; claim_id: string | null; attempt: string | null; manifest_hash: string; lease_until: number; revision: number | null };
const committed = (db: D1Database, id: string, claim: string) => db.prepare(`UPDATE recorder_items SET state='committed', claim_id=NULL, attempt=NULL, manifest_hash=NULL, lease_until=NULL
  WHERE meeting_id=?1 AND claim_id=?2 AND EXISTS (SELECT 1 FROM meetings WHERE id=?1 AND status <> 'uploading')`).bind(id, claim);
/** Only the winning claim can insert the candidate meeting. Text-only imports finish in this same transaction. */
export async function reserve(env: Env, user: User, s: Source, raw: Manifest, attempt: string, authoritative = false): Promise<Reservation> {
  const m = normalizeRecording(raw), { DB } = env, id = crypto.randomUUID(), claim = crypto.randomUUID(), now = Date.now();
  // Workflow IDs are visible to the caller. Keep them separate from client retry tokens.
  attempt = (authoritative ? "job/" : "local/") + attempt;
  const revision = authoritative && m.revision && Number.isFinite(Date.parse(m.revision)) ? Date.parse(m.revision) : null;
  const key = [user.id, s.provider, s.id, m.kind, await digest(m.externalId)], hash = await fingerprint(m, s.folderId);
  const insert = await insertMeeting(env, user, { id, filename: m.audio?.filename ?? "recording.txt", language: m.language, contentType: m.audio?.contentType ?? "text/plain",
    size: m.audio?.size ?? 0, folderId: s.folderId, uploadId: null, url: null }, { claim, title: m.title, createdAt: m.createdAt });
  const [won] = await DB.batch([
    DB.prepare(`INSERT INTO recorder_items (user_id,provider,source_id,kind,external_id,state,claim_id,attempt,manifest_hash,lease_until,first_seen_at,imported_transcript,timed,revision)
      VALUES (?,?,?,?,?,'reserved',?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).bind(...key, claim, attempt, hash, now + day, now, Number(!!m.segments.length), Number(m.timed), revision),
    insert,
    DB.prepare("UPDATE recorder_items SET meeting_id = ? WHERE claim_id = ?").bind(id, claim),
    ...(m.audio ? [] : [...importStatements(DB, id, m, claim), committed(DB, id, claim)]),
  ]);
  if (won!.meta.changes) {
    if (!m.audio) return { status: "created", id };
    return bindUpload(env, id, claim, m.audio.contentType);
  }
  const item = await DB.prepare("SELECT * FROM recorder_items WHERE " + identity).bind(...key).first<Item>();
  const existing = item?.meeting_id;
  if (!existing) return { status: "skipped" };
  const meeting = await accessible(DB, user, existing);
  if (!meeting) return { status: "skipped" };
  if (meeting.status !== "uploading") {
    if (item.claim_id) await committed(DB, existing, item.claim_id).run();
    if (revision && item.revision && revision > item.revision && await enrich(DB, user, existing, revision, m)) return { status: "enriched", id: existing };
    return { status: "existing", id: existing };
  }
  if (!authoritative && item.manifest_hash !== hash) throw bad("A different import is in progress.", 409);
  if (item.attempt !== attempt) return { status: "pending", id: existing, retryable: true };
  if (item.manifest_hash !== hash || !item.claim_id || item.lease_until <= now) throw bad("Upload manifest changed or expired.", 409);
  return bindUpload(env, existing, item.claim_id, meeting.contentType);
}

async function bindUpload(env: Env, id: string, claim: string, contentType: string): Promise<Reservation> {
  const bound = await env.DB.prepare("SELECT upload_id FROM meetings WHERE id=?").bind(id).first<string>("upload_id");
  if (!bound) {
    const upload = await env.FILES.createMultipartUpload(audioKey(id), { httpMetadata: { contentType }, customMetadata: { claim } });
    const r = await env.DB.prepare(`UPDATE meetings SET upload_id=? WHERE id=? AND status='uploading' AND upload_id IS NULL
      AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id=meetings.id AND claim_id=?)`).bind(upload.uploadId, id, claim).run();
    if (!r.meta.changes) await upload.abort();
  }
  return { status: "pending", id, claim, partSize: PART_SIZE };
}

export async function openClaim(env: Env, user: User, s: Source, id: string, claim: string, manifest?: Manifest) {
  const m = await accessible(env.DB, user, id);
  if (!m) throw bad("Unknown recording.", 404);
  if (!s.paths.length || (s.folderId && (m.folderId !== s.folderId || folderLevel(await reach(env.DB, user), s.folderId) !== 2))) throw bad("Recorder destination unavailable.", 403);
  const attachment = m.status === "ready";
  if (!attachment && m.folderId !== (s.folderId ?? null)) throw bad("Recorder destination changed.", 409);
  const fields = attachment ? "a.size,a.upload_id,a.manifest_hash" : "m.size,m.upload_id,r.manifest_hash";
  const guard = attachment ? "m.size=0 AND a.claim_id=? AND a.lease_until>?" : "m.status='uploading' AND r.claim_id=? AND r.lease_until>?";
  const row = await env.DB.prepare(`SELECT ${fields} FROM meetings m JOIN recorder_items r ON r.meeting_id=m.id
    LEFT JOIN recorder_attachments a ON a.meeting_id=m.id WHERE m.id=? AND r.user_id=? AND r.provider=? AND r.source_id=? AND ${guard} AND m.deleted_at IS NULL`)
    .bind(id, user.id, s.provider, s.id, claim, Date.now()).first<{ size: number; upload_id: string; manifest_hash: string }>();
  if (!row?.upload_id || (manifest && await fingerprint(manifest, s.folderId) !== row.manifest_hash)) throw bad("Upload claim or manifest mismatch.", 409);
  const table = attachment ? "recorder_attachments" : "recorder_items";
  const now = Date.now();
  const renewed = await env.DB.prepare(`UPDATE ${table} SET lease_until=? WHERE meeting_id=? AND claim_id=? AND lease_until>?`)
    .bind(now + day, id, claim, now).run();
  if (!renewed.meta.changes) throw bad("Upload expired.", 409);
  return { attachment, size: row.size, upload: env.FILES.resumeMultipartUpload(audioKey(id), row.upload_id) };
}

export async function finish(env: Env, user: User, s: Source, id: string, claim: string, m: Manifest, parts: unknown, origin: string): Promise<IngestResult> {
  const { DB } = env, { upload, size, attachment } = await openClaim(env, user, s, id, claim, m);
  if (!Array.isArray(parts) || (parts.length !== Math.ceil(size / PART_SIZE) && !(parts.length === 0 && await env.FILES.head(audioKey(id)))) || parts.some((p, i) => p?.partNumber !== i + 1)) throw bad("Invalid part order.");
  await completeUpload(env, id, upload, size, parts, claim);
  // R2 completion can take long enough for the destination or permissions to change.
  await openClaim(env, user, s, id, claim, m);
  if (attachment) {
    await finishAttachment(env, user, id, claim, m);
    return { id, status: "enriched" };
  }
  if (m.segments.length || m.summary) {
    const changes = await DB.batch([...importStatements(DB, id, m, claim), committed(DB, id, claim)]);
    if (!changes.at(-1)?.meta.changes) throw bad("Upload already finalized.", 409);
  } else {
    await startRun(env, user.id, id, "audio", "'uploading'", { origin, recorderClaim: claim });
    await DB.batch([committed(DB, id, claim), DB.prepare("UPDATE meetings SET upload_id=NULL WHERE id=?").bind(id)]);
  }
  return { id, status: "created" };
}

/** A newer provider snapshot may fill an empty field on a pristine, unshared import. */
async function enrich(db: D1Database, user: User, id: string, revision: number, m: Manifest) {
  const row = await db.prepare("SELECT summary IS NULL AS missing FROM meetings WHERE id=?").bind(id).first<{ missing: number }>();
  if (!row) return false;
  const guard = `id=?1 AND owner_id IS ?2 AND deleted_at IS NULL AND status='ready' AND updated_at IS NULL
    AND run_id IS NULL AND summary_rev=1 AND summary_edited=0 AND summary_versions='{}'
    AND NOT EXISTS (SELECT 1 FROM public_links WHERE meeting_id=?1)
    AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id=?1 AND state='committed' AND revision<?3)`;
  const stmt = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(id, ownerOf(user), revision, ...args);
  if (row.missing) {
    if (!m.summary || m.summary.sections.some((s) => s.blocks.some((b) => b.segment != null))) return false;
    const [saved] = await db.batch([
      stmt(`UPDATE meetings SET summary=?4,minutes_language=?5,summary_rev=summary_rev+1,updated_at=?6 WHERE ${guard} AND summary IS NULL`,
        JSON.stringify(m.summary), m.summaryLanguage ?? null, Date.now()),
      db.prepare("UPDATE recorder_items SET revision=? WHERE meeting_id=? AND changes()=1").bind(revision, id),
    ]);
    return !!saved!.meta.changes;
  }
  if (!m.segments.length) return false;
  const token = crypto.randomUUID();
  const [claimed] = await db.batch([
    stmt(`UPDATE recorder_items SET claim_id=?4 WHERE meeting_id=?1 AND EXISTS (SELECT 1 FROM meetings WHERE ${guard})
      AND NOT EXISTS (SELECT 1 FROM segments WHERE meeting_id=?1) AND NOT EXISTS (SELECT 1 FROM speakers WHERE meeting_id=?1)`, token),
    ...batches(m.segments).map(({ json }) => db.prepare(`INSERT INTO segments SELECT ?1,value->>'idx',value->>'speaker',value->>'start',value->>'end',value->>'text'
      FROM json_each(?2) WHERE EXISTS (SELECT 1 FROM recorder_items WHERE claim_id=?3)`).bind(id, json, token)),
    db.prepare("INSERT INTO speakers SELECT ?, key, value FROM json_each(?) WHERE EXISTS (SELECT 1 FROM recorder_items WHERE claim_id=?)").bind(id, JSON.stringify(m.speakers), token),
    db.prepare("UPDATE meetings SET updated_at=?,duration=COALESCE(duration,?) WHERE id=? AND EXISTS (SELECT 1 FROM recorder_items WHERE claim_id=?)").bind(Date.now(), m.duration, id, token),
    db.prepare("UPDATE recorder_items SET imported_transcript=1,timed=?,revision=?,claim_id=NULL WHERE claim_id=?").bind(Number(m.timed), revision, token),
  ]);
  return !!claimed!.meta.changes;
}
