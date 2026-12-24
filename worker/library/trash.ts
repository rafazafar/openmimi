import { isWorking, type Status } from "../../shared/meetings";
import { audioKey } from "../db";
const CLAIMED = -1;
/** Takes a record out of reach of "Restore" before it is deleted. False when somebody restored it first. */
export const claim = async (db: D1Database, id: string, before: number) =>
  (
    await db
      .prepare(`UPDATE meetings SET deleted_at = ${CLAIMED} WHERE id = ? AND deleted_at < ?`)
      .bind(id, before)
      .run()
  ).meta.changes > 0;
export async function deleteForever(env: Env, id: string) {
  const { DB, FILES, PROCESS } = env,
    m = await DB.prepare("SELECT status, run_id, upload_id FROM meetings WHERE id = ?")
      .bind(id)
      .first<{ status: Status; run_id: string | null; upload_id: string }>();
  if (!m) return;
  const attachment = await DB.prepare("SELECT upload_id FROM recorder_attachments WHERE meeting_id=?")
    .bind(id)
    .first<string>("upload_id");
  if (attachment)
    await FILES.resumeMultipartUpload(audioKey(id), attachment)
      .abort()
      .catch(() => undefined);
  if (m.status === "uploading" && m.upload_id)
    await FILES.resumeMultipartUpload(audioKey(id), m.upload_id)
      .abort()
      .catch(() => undefined);
  if (m.run_id && isWorking(m.status))
    await PROCESS.get(m.run_id)
      .then((i) => i.terminate())
      .catch(() => undefined);
  // Files go first: if this stops halfway the meeting is still listed and can be deleted again.
  for (let more = true; more;) {
    const { objects, truncated } = await FILES.list({ prefix: `${id}/` });
    if (objects.length) await FILES.delete(objects.map((o) => o.key));
    more = truncated;
  }
  await DB.prepare("DELETE FROM meetings WHERE id = ?").bind(id).run();
}

export function restore(db: D1Database, id: string) {
  return db
    .prepare(
      `UPDATE meetings SET deleted_at = NULL, restored_at = ? WHERE id = ? AND deleted_at <> ${CLAIMED}`,
    )
    .bind(Date.now(), id)
    .run();
}
