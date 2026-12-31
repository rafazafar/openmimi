import { manifests } from "../../shared/recorders/catalog";
import { normalizeRecording } from "../../shared/recorders/normalize";
import type { IngestResult, Manifest } from "../../shared/recorders/types";
import { PART_SIZE } from "../../shared/uploads";
import type { User } from "../auth";
import { audioKey } from "../db";
import { bad } from "../http";
import { batches, completeUpload, insertMeeting } from "../ingest";
import { importStatements, startRun } from "../meetings/lifecycle";
import { finishAttachment } from "./attach";
import type { Source } from "./config";
import {
  accessible,
  current,
  digest,
  guard,
  meetingGuard,
  fingerprint,
  identity,
  type Reservation,
} from "./store";

const day = 86400000;
type Item = {
  meeting_id: string | null;
  state: string;
  claim_id: string | null;
  attempt: string | null;
  manifest_hash: string;
  lease_until: number;
  revision: number | null;
};
const committed = (db: D1Database, id: string, claim: string) =>
  db
    .prepare(
      `UPDATE recorder_items SET state='committed', claim_id=NULL, attempt=NULL, manifest_hash=NULL, lease_until=NULL
  WHERE meeting_id=? AND claim_id=? AND changes()=1`,
    )
    .bind(id, claim);
export function measuredManifest(m: Manifest, size: number) {
  return normalizeRecording({ ...m, audio: { ...m.audio, size } });
}

/** Only the winning claim can insert the candidate meeting. Text-only imports finish in this same transaction. */
export async function reserve(
  env: Env,
  user: User,
  s: Source,
  raw: Manifest,
  attempt: string,
  {
    authoritative = false,
    origin,
    measureSize = false,
  }: {
    authoritative?: boolean;
    origin?: string;
    /** The provider does not supply the final audio size. */
    measureSize?: boolean;
  } = {},
): Promise<Reservation & { measured?: Manifest }> {
  await current(env, user, s);
  const g = guard(s);
  const m = normalizeRecording(raw),
    { DB } = env,
    id = crypto.randomUUID(),
    claim = crypto.randomUUID(),
    now = Date.now();
  // Workflow IDs are visible to the caller. Keep them separate from client retry tokens.
  attempt = (authoritative ? "job/" : "local/") + attempt;
  const revision =
    authoritative && m.revision && Number.isFinite(Date.parse(m.revision)) ? Date.parse(m.revision) : null;
  const key = [user.id, s.provider, s.id, m.kind, await digest(m.externalId)],
    hash = await fingerprint(m, s.folderId);
  const policy = manifests[s.provider];
  const manualBluetooth = !!(
    origin &&
    !authoritative &&
    m.audio &&
    policy.bluetoothFiles &&
    policy.hashedAudio &&
    !s.bridgeHash &&
    !s.webhook
  );
  const selectedCloudFile = authoritative && policy.oauth && s.configuredFolderId !== undefined;
  // A deliberate file import can replace its own deletion marker. The
  // same atomic write keeps concurrent selections, syncs and retries from
  // replacing a pending upload or a meeting that still exists in Trash.
  const conflict =
    manualBluetooth || selectedCloudFile
      ? `ON CONFLICT(user_id,provider,source_id,kind,external_id) DO UPDATE SET
        state='reserved', claim_id=excluded.claim_id, attempt=excluded.attempt,
        manifest_hash=excluded.manifest_hash, lease_until=excluded.lease_until,
        first_seen_at=excluded.first_seen_at, imported_transcript=excluded.imported_transcript,
        timed=excluded.timed, revision=excluded.revision
       WHERE recorder_items.state='tombstone' AND recorder_items.meeting_id IS NULL`
      : "ON CONFLICT DO NOTHING";
  const insert = await insertMeeting(
    env,
    user,
    {
      id,
      filename: m.audio?.filename ?? "recording.txt",
      language: m.language,
      contentType: m.audio?.contentType ?? "text/plain",
      size: m.audio?.size ?? 0,
      folderId: s.folderId,
      uploadId: null,
      url: null,
    },
    { claim, title: m.title, createdAt: m.createdAt },
  );
  const [won] = await DB.batch([
    DB.prepare(
      `INSERT INTO recorder_items (user_id,provider,source_id,kind,external_id,state,claim_id,attempt,manifest_hash,lease_until,first_seen_at,imported_transcript,timed,revision)
      SELECT ?,?,?,?,?,'reserved',?,?,?,?,?,?,?,? WHERE ${g.sql} ${conflict}`,
    ).bind(
      ...key,
      claim,
      attempt,
      hash,
      now + day,
      now,
      Number(!!m.segments.length),
      Number(m.timed),
      revision,
      ...g.args,
    ),
    insert,
    DB.prepare("UPDATE recorder_items SET meeting_id = ? WHERE claim_id = ?").bind(id, claim),
    ...(m.audio ? [] : [...importStatements(DB, id, m, claim), committed(DB, id, claim)]),
  ]);
  if (won!.meta.changes) {
    if (!m.audio) return { status: "created", id };
    return bindUpload(env, id, claim, m.audio.contentType);
  }
  await current(env, user, s);
  const item = await DB.prepare("SELECT * FROM recorder_items WHERE " + identity)
    .bind(...key)
    .first<Item>();
  const existing = item?.meeting_id;
  if (!existing) return { status: "skipped" };
  const meeting = await accessible(DB, user, existing);
  if (!meeting) return { status: "skipped" };
  if (meeting.status !== "uploading") {
    // Recover uploads finalized by older Workers before the claim was committed atomically.
    if (item.claim_id) {
      const g = meetingGuard(user, s);
      await DB.prepare(
        `UPDATE recorder_items SET state='committed', claim_id=NULL, attempt=NULL, manifest_hash=NULL, lease_until=NULL
        WHERE meeting_id=? AND claim_id=? AND EXISTS (SELECT 1 FROM meetings WHERE id=? AND status<>'uploading' AND ${g.sql})`,
      )
        .bind(existing, item.claim_id, existing, ...g.args)
        .run();
    }
    if (
      revision &&
      item.revision &&
      revision > item.revision &&
      (await enrich(DB, user, s, existing, revision, m))
    )
      return { status: "enriched", id: existing };
    return { status: "existing", id: existing };
  }
  if (meeting.folderId !== (s.folderId ?? null)) throw bad("Recorder destination changed.", 409);
  if (!authoritative && item.manifest_hash !== hash) throw bad("A different import is in progress.", 409);
  // R2 closes the upload ID when it joins the parts. A new Bluetooth tab
  // can finish saving the same verified file, but cannot write to another
  // attempt's upload or receive its claim.
  const reopened = manualBluetooth && item.attempt?.startsWith("local/");
  if (
    origin &&
    !authoritative &&
    m.audio &&
    item.claim_id &&
    item.lease_until > now &&
    (item.attempt === attempt || reopened) &&
    (await env.FILES.head(audioKey(existing)))
  ) {
    await finish(env, user, s, existing, item.claim_id, m, [], origin);
    return { status: "existing", id: existing };
  }
  if (item.attempt !== attempt) return { status: "pending", id: existing, retryable: true };
  if (!item.claim_id || item.lease_until <= now) throw bad("Upload manifest changed or expired.", 409);
  if (item.manifest_hash === hash) return bindUpload(env, existing, item.claim_id, meeting.contentType);
  // The same job can stop after it saves the measured size. All other fields must still match.
  if (authoritative && measureSize && m.audio) {
    const size = await DB.prepare("SELECT size FROM meetings WHERE id=?")
      .bind(existing)
      .first<number>("size");
    if (size) {
      const measured = measuredManifest(m, size);
      if (item.manifest_hash === (await fingerprint(measured, s.folderId)))
        return { ...(await bindUpload(env, existing, item.claim_id, meeting.contentType)), measured };
    }
  }
  throw bad("Upload manifest changed or expired.", 409);
}

async function bindUpload(env: Env, id: string, claim: string, contentType: string): Promise<Reservation> {
  const bound = await env.DB.prepare("SELECT upload_id FROM meetings WHERE id=?")
    .bind(id)
    .first<string>("upload_id");
  if (!bound) {
    const upload = await env.FILES.createMultipartUpload(audioKey(id), {
      httpMetadata: { contentType },
      customMetadata: { claim },
    });
    const r = await env.DB.prepare(
      `UPDATE meetings SET upload_id=? WHERE id=? AND status='uploading' AND upload_id IS NULL
      AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id=meetings.id AND claim_id=?)`,
    )
      .bind(upload.uploadId, id, claim)
      .run();
    if (!r.meta.changes) await upload.abort();
  }
  return { status: "pending", id, claim, partSize: PART_SIZE };
}

export async function openClaim(
  env: Env,
  user: User,
  s: Source,
  id: string,
  claim: string,
  manifest?: Manifest,
) {
  await current(env, user, s);
  const g = meetingGuard(user, s);
  // Keep claim validity out of WHERE so only an authorized meeting can return 409.
  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT status,
      CASE WHEN status='ready' THEN a.size ELSE meetings.size END AS size,
      CASE WHEN status='ready' THEN a.upload_id ELSE meetings.upload_id END AS upload_id,
      CASE WHEN status='ready' THEN a.manifest_hash ELSE r.manifest_hash END AS manifest_hash,
      CASE WHEN status='ready' THEN meetings.size=0 AND a.claim_id=? AND a.lease_until>?
        ELSE status='uploading' AND r.claim_id=? AND r.lease_until>? END AS valid
    FROM meetings JOIN recorder_items r ON r.meeting_id=meetings.id
    LEFT JOIN recorder_attachments a ON a.meeting_id=meetings.id
    WHERE meetings.id=? AND ${g.sql}`,
  )
    .bind(claim, now, claim, now, id, ...g.args)
    .first<{ status: string; size: number; upload_id: string; manifest_hash: string; valid: number }>();
  if (!row || !s.paths.length || !(await accessible(env.DB, user, id))) throw bad("Unknown recording.", 404);
  const attachment = row.status === "ready";
  if (
    !row.valid ||
    !row.upload_id ||
    (manifest && (await fingerprint(manifest, s.folderId)) !== row.manifest_hash)
  )
    throw bad("Upload claim or manifest mismatch.", 409);
  const table = attachment ? "recorder_attachments" : "recorder_items";
  const renewed = await env.DB.prepare(
    `UPDATE ${table} SET lease_until=? WHERE meeting_id=? AND claim_id=? AND lease_until>?
    AND EXISTS (SELECT 1 FROM meetings WHERE id=? AND ${g.sql})`,
  )
    .bind(now + day, id, claim, now, id, ...g.args)
    .run();
  if (!renewed.meta.changes) throw bad("Upload expired.", 409);
  return { attachment, size: row.size, upload: env.FILES.resumeMultipartUpload(audioKey(id), row.upload_id) };
}

export async function finish(
  env: Env,
  user: User,
  s: Source,
  id: string,
  claim: string,
  m: Manifest,
  parts: unknown,
  origin: string,
): Promise<IngestResult> {
  const { DB } = env,
    { upload, size, attachment } = await openClaim(env, user, s, id, claim, m);
  if (
    !Array.isArray(parts) ||
    (parts.length !== Math.ceil(size / PART_SIZE) &&
      !(parts.length === 0 && (await env.FILES.head(audioKey(id))))) ||
    parts.some((p, i) => p?.partNumber !== i + 1)
  )
    throw bad("Invalid part order.");
  await completeUpload(env, id, upload, size, parts, claim);
  // R2 completion can take long enough for the destination or permissions to change.
  await openClaim(env, user, s, id, claim, m);
  if (attachment) {
    await finishAttachment(env, user, s, id, claim, m);
    return { id, status: "enriched" };
  }
  const g = meetingGuard(user, s);
  if (m.segments.length || m.summary) {
    // Only a successful authorization can mint the internal claim used by every
    // transcript, speaker, translation and meeting write in this transaction.
    const token = crypto.randomUUID();
    const changes = await DB.batch([
      DB.prepare(
        `UPDATE recorder_items SET claim_id=? WHERE meeting_id=? AND state='reserved' AND claim_id=? AND lease_until>?
        AND EXISTS (SELECT 1 FROM meetings WHERE id=? AND status='uploading' AND ${g.sql})`,
      ).bind(token, id, claim, Date.now(), id, ...g.args),
      ...importStatements(DB, id, m, token),
      committed(DB, id, token),
    ]);
    if (!changes.at(-1)?.meta.changes) throw bad("Upload changed or already finalized.", 409);
  } else {
    await startRun(env, user.id, id, "upload", {
      origin,
      recorder: { claim, guard: g, commit: committed(DB, id, claim) },
    });
  }
  return { id, status: "created" };
}

/** A newer provider snapshot may fill an empty field on a pristine, unshared import. */
async function enrich(db: D1Database, user: User, s: Source, id: string, revision: number, m: Manifest) {
  const row = await db
    .prepare("SELECT summary IS NULL AS missing FROM meetings WHERE id=?")
    .bind(id)
    .first<{ missing: number }>();
  if (!row) return false;
  const g = meetingGuard(user, s);
  const pristine = `id=?1 AND status='ready' AND updated_at IS NULL
    AND run_id IS NULL AND summary_rev=1 AND summary_edited=0 AND summary_versions='{}'
    AND NOT EXISTS (SELECT 1 FROM public_links WHERE meeting_id=?1)
    AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id=?1 AND state='committed' AND revision<?2) AND ${g.sql}`;
  const stmt = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(id, revision, ...args, ...g.args);
  if (row.missing) {
    if (!m.summary || m.summary.sections.some((s) => s.blocks.some((b) => b.segment != null))) return false;
    const [saved] = await db.batch([
      stmt(
        `UPDATE meetings SET summary=?3,minutes_language=?4,summary_rev=summary_rev+1,updated_at=?5 WHERE ${pristine} AND summary IS NULL`,
        JSON.stringify(m.summary),
        m.summaryLanguage ?? null,
        Date.now(),
      ),
      db
        .prepare("UPDATE recorder_items SET revision=? WHERE meeting_id=? AND changes()=1")
        .bind(revision, id),
    ]);
    return !!saved!.meta.changes;
  }
  if (!m.segments.length) return false;
  const token = crypto.randomUUID();
  const [claimed] = await db.batch([
    stmt(
      `UPDATE recorder_items SET claim_id=?3 WHERE meeting_id=?1 AND EXISTS (SELECT 1 FROM meetings WHERE ${pristine})
      AND NOT EXISTS (SELECT 1 FROM segments WHERE meeting_id=?1) AND NOT EXISTS (SELECT 1 FROM speakers WHERE meeting_id=?1)`,
      token,
    ),
    ...batches(m.segments).map(({ json }) =>
      db
        .prepare(
          `INSERT INTO segments SELECT ?1,value->>'idx',value->>'speaker',value->>'start',value->>'end',value->>'text'
      FROM json_each(?2) WHERE EXISTS (SELECT 1 FROM recorder_items WHERE claim_id=?3)`,
        )
        .bind(id, json, token),
    ),
    db
      .prepare(
        "INSERT INTO speakers SELECT ?, key, value FROM json_each(?) WHERE EXISTS (SELECT 1 FROM recorder_items WHERE claim_id=?)",
      )
      .bind(id, JSON.stringify(m.speakers), token),
    db
      .prepare(
        "UPDATE meetings SET updated_at=?,duration=COALESCE(duration,?) WHERE id=? AND EXISTS (SELECT 1 FROM recorder_items WHERE claim_id=?)",
      )
      .bind(Date.now(), m.duration, id, token),
    db
      .prepare(
        "UPDATE recorder_items SET imported_transcript=1,timed=?,revision=?,claim_id=NULL WHERE claim_id=?",
      )
      .bind(Number(m.timed), revision, token),
  ]);
  return !!claimed!.meta.changes;
}
