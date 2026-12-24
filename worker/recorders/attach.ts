import type { Manifest } from "../../shared/recorders/types";
import { PART_SIZE } from "../../shared/uploads";
import type { User } from "../auth";
import { audioKey } from "../db";
import { bad } from "../http";
import type { Source } from "./config";
import { accessible, current, digest, meetingGuard, fingerprint, identity, type Reservation } from "./store";

const eligible = `status='ready' AND meetings.size=0 AND content_type='text/plain' AND source_url IS NULL
  AND NOT EXISTS (SELECT 1 FROM public_links WHERE meeting_id=meetings.id)`;
export async function attach(
  env: Env,
  user: User,
  s: Source,
  m: Manifest,
  attempt: string,
): Promise<Reservation> {
  await current(env, user, s);
  const g = meetingGuard(user, s);
  if (!m.audio) throw bad("Select audio to attach.");
  const { DB, FILES } = env;
  const id = await DB.prepare("SELECT meeting_id FROM recorder_items WHERE state='committed' AND " + identity)
    .bind(user.id, s.provider, s.id, m.kind, await digest(m.externalId))
    .first<string>("meeting_id");
  const meeting = id && (await accessible(DB, user, id));
  if (!id || !meeting) throw bad("Unknown recording.", 404);
  if (meeting.folderId !== (s.folderId ?? null)) throw bad("Recorder destination changed.", 409);
  const hash = await fingerprint(m, s.folderId),
    claim = crypto.randomUUID();
  async function pending(id: string): Promise<Reservation | null> {
    const current = await DB.prepare(
      `SELECT a.claim_id,a.attempt,a.manifest_hash,a.lease_until FROM recorder_attachments a
      JOIN meetings ON meetings.id=a.meeting_id WHERE meetings.id=? AND ${eligible} AND ${g.sql}`,
    )
      .bind(id, ...g.args)
      .first<{ attempt: string; manifest_hash: string; claim_id: string; lease_until: number }>();
    if (!current) return null;
    if (current.lease_until <= Date.now() || current.manifest_hash !== hash)
      throw bad("Attachment changed or expired.", 409);
    return current.attempt === attempt
      ? { status: "pending", id, claim: current.claim_id, partSize: PART_SIZE }
      : { status: "pending", id, retryable: true };
  }
  const existing = await pending(id);
  if (existing) return existing;
  const upload = await FILES.createMultipartUpload(audioKey(id), {
    httpMetadata: { contentType: m.audio.contentType },
    customMetadata: { claim },
  });
  try {
    const result = await DB.prepare(
      `INSERT INTO recorder_attachments SELECT id,?,?,?,?,?,summary_rev,? FROM meetings WHERE id=? AND ${eligible} AND ${g.sql} ON CONFLICT DO NOTHING`,
    )
      .bind(claim, attempt, upload.uploadId, hash, m.audio.size, Date.now() + 86400000, id, ...g.args)
      .run();
    if (result.meta.changes) return { status: "pending", id, claim, partSize: PART_SIZE };
  } catch (e) {
    await upload.abort();
    throw e;
  }
  await upload.abort();
  const winner = await pending(id);
  if (winner) return winner;
  throw bad("Only unshared text recordings can receive audio.", 409);
}

export async function finishAttachment(
  env: Env,
  user: User,
  s: Source,
  id: string,
  claim: string,
  m: Manifest,
) {
  const audio = m.audio!,
    g = meetingGuard(user, s);
  const [saved] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE meetings SET size=?,content_type=?,filename=?,updated_at=? WHERE id=? AND ${eligible} AND ${g.sql}
      AND EXISTS (SELECT 1 FROM recorder_attachments WHERE meeting_id=meetings.id AND claim_id=? AND revision=meetings.summary_rev AND lease_until>?)`,
    ).bind(audio.size, audio.contentType, audio.filename, Date.now(), id, ...g.args, claim, Date.now()),
    env.DB.prepare("DELETE FROM recorder_attachments WHERE claim_id=? AND changes()=1").bind(claim),
  ]);
  if (!saved!.meta.changes) {
    // Fence stale finishers before removing only the file belonging to this failed attachment.
    const expired = await env.DB.prepare(
      `UPDATE recorder_attachments SET lease_until=0 WHERE meeting_id=? AND claim_id=?
      AND EXISTS (SELECT 1 FROM meetings WHERE id=recorder_attachments.meeting_id AND size=0)`,
    )
      .bind(id, claim)
      .run();
    if (expired.meta.changes) {
      const key = audioKey(id);
      if ((await env.FILES.head(key))?.customMetadata?.claim === claim) await env.FILES.delete(key);
      await env.DB.prepare("DELETE FROM recorder_attachments WHERE claim_id=?").bind(claim).run();
    }
    throw bad("The meeting changed while uploading.", 409);
  }
}
