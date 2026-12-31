import type { DowayImportEntry, RecordedMeeting } from "../../shared/recorders/connections";
import type { IngestResult, Manifest } from "../../shared/recorders/types";
import { folderEditGuard, folderLevel, oneMeeting, reach } from "../access";
import { ownerOf, type User } from "../auth";
import { changed } from "./body";
import type { Source } from "./config";
import { grace } from "./crypto";
import { destination } from "./validation";

export async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}

export type Reservation = IngestResult & { claim?: string; partSize?: number };
export const identity = "user_id = ? AND provider = ? AND source_id = ? AND kind = ? AND external_id = ?";
export const fingerprint = (r: Manifest, folderId?: string) => digest([folderId, r]);

type UploadClaim = { id: string; uploadId: string; claim: string };
const activeUpload = `id=? AND upload_id=? AND status='uploading'
  AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id=meetings.id AND claim_id=? AND state='reserved')`;

export function releaseUpload(db: D1Database, { id, uploadId, claim }: UploadClaim) {
  return db.prepare(`DELETE FROM meetings WHERE ${activeUpload}`).bind(id, uploadId, claim).run();
}

/** Record the measured size and the matching manifest in one transaction. */
export async function saveUploadSize(
  db: D1Database,
  { id, uploadId, claim }: UploadClaim,
  size: number,
  hash: string,
) {
  const [, item] = await db.batch([
    db.prepare(`UPDATE meetings SET size=? WHERE ${activeUpload}`).bind(size, id, uploadId, claim),
    db
      .prepare("UPDATE recorder_items SET manifest_hash=? WHERE meeting_id=? AND claim_id=? AND changes()=1")
      .bind(hash, id, claim),
  ]);
  if (!item?.meta.changes) throw changed();
}

export async function accessible(db: D1Database, user: User, id: string) {
  const m = await oneMeeting(db, await reach(db, user), id);
  return m && !m.deletedAt && m.level === 2 && m.ownerId === ownerOf(user) ? m : null;
}

/** Include in the write itself, so disconnect or a revision change wins even after slow I/O. */
export function guard(s: Source) {
  if (!s.ingestRevision) return { sql: "1", args: [] };
  const conditions = ["id=?", "user_id=?", "provider=?", "ingest_revision=?", "folder_id IS ?"];
  const configured = s.configuredFolderId === undefined ? (s.folderId ?? null) : s.configuredFolderId;
  const args: (string | number | null)[] = [s.id, s.userId, s.provider, s.ingestRevision, configured];
  if (s.bridgeHash) {
    conditions.push("bridge_token_hash=?");
    args.push(s.bridgeHash);
  }
  if (s.webhook) {
    conditions.push("webhook_id=?", "revision=?");
    args.push(s.webhook.id, s.webhook.revision);
    if (s.webhook.previousAt != null) {
      // The delivery may have spent time in R2 since verification.
      conditions.push("rotated_at=?", "round(unixepoch('subsec') * 1000) - rotated_at BETWEEN 0 AND ?");
      args.push(s.webhook.previousAt, grace);
    }
  }
  if (s.folderId && s.configuredFolderId !== undefined) {
    // A signed-in person explicitly chose this project for a single file.
    const editable = folderEditGuard(s.folderId, s.userId);
    conditions.push(editable.sql);
    args.push(...editable.args);
  } else if (s.folderId) {
    conditions.push("EXISTS (SELECT 1 FROM folders WHERE id=? AND owner_id IS ?)");
    args.push(s.folderId, s.userId === "everyone" ? null : s.userId);
  }
  return { sql: `EXISTS (SELECT 1 FROM recorder_connections WHERE ${conditions.join(" AND ")})`, args };
}

/** Use against the actual meetings row, including when the destination is unassigned. */
export function meetingGuard(user: User, s: Source) {
  const g = guard(s);
  return {
    sql: `meetings.owner_id IS ? AND meetings.folder_id IS ? AND meetings.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id=meetings.id AND user_id=? AND provider=? AND source_id=?)
    AND ${g.sql}`,
    args: [ownerOf(user), s.folderId ?? null, user.id, s.provider, s.id, ...g.args],
  };
}
export async function current(env: Env, user: User, s: Source) {
  await destination(env.DB, user, s.folderId, !!s.ingestRevision && s.configuredFolderId === undefined);
  const g = guard(s);
  if (
    s.ingestRevision &&
    !(await env.DB.prepare("SELECT 1 WHERE " + g.sql)
      .bind(...g.args)
      .first())
  )
    throw changed();
}

export async function readJob(db: D1Database, user: User, id: string) {
  const row = await db
    .prepare("SELECT state, result, operation FROM recorder_jobs WHERE id=? AND user_id=?")
    .bind(id, user.id)
    .first<{ state: string; result: string | null; operation: string }>();
  if (!row) return null;
  const result: { items?: (IngestResult & { folderId?: string | null })[] } | null =
    row.result && JSON.parse(row.result);
  for (const item of result?.items ?? []) {
    if (!item.id) continue;
    const meeting = await accessible(db, user, item.id);
    if (!meeting) delete item.id;
    else if (row.operation === "plaud_import") item.folderId = meeting.folderId;
  }
  return { state: row.state, result };
}

async function visibleImports<Row extends RecordedMeeting & { trashed: number }>(
  db: D1Database,
  user: User,
  rows: Row[],
) {
  const access = rows.some((row) => row.folderId) ? await reach(db, user) : null;
  return rows.map(({ trashed, ...row }) => {
    if (trashed) row.inTrash = true;
    if (row.folderId && access && !folderLevel(access, row.folderId)) row.folderId = null;
    return row;
  });
}

/** Use the same account and file identity as the import reservation, even after a rename or move. */
export async function fileImports(db: D1Database, user: User, source: Source, ids: string[]) {
  const meetings = new Map<string, RecordedMeeting>();
  if (!ids.length) return meetings;
  const byHash = new Map(await Promise.all(ids.map(async (id) => [await digest(id), id] as const)));
  const { results } = await db
    .prepare(
      `SELECT r.external_id AS hash, m.id, m.folder_id AS folderId, m.deleted_at IS NOT NULL AS trashed
     FROM recorder_items r JOIN meetings m ON m.id=r.meeting_id
     WHERE r.user_id=? AND r.provider=? AND r.source_id=? AND r.kind='files' AND r.state='committed'
       AND r.external_id IN (SELECT value FROM json_each(?))
       AND m.owner_id IS ? AND (m.deleted_at IS NULL OR m.deleted_at>0) AND m.status<>'uploading'`,
    )
    .bind(user.id, source.provider, source.id, JSON.stringify([...byHash.keys()]), ownerOf(user))
    .all<RecordedMeeting & { hash: string; trashed: number }>();
  for (const { hash, ...row } of await visibleImports(db, user, results)) {
    meetings.set(byHash.get(hash)!, row);
  }
  return meetings;
}

// Match the recorder's list in the browser. A refresh never sends the names of
// unselected recordings. Use the original MP3 name even if a meeting was renamed.
export async function dowayImports(db: D1Database, user: User, after = "") {
  const { results } = await db
    .prepare(
      `SELECT m.id, m.folder_id AS folderId, m.filename, m.size, m.deleted_at IS NOT NULL AS trashed
     FROM recorder_items r JOIN meetings m ON m.id=r.meeting_id
     WHERE r.user_id=? AND r.provider='doway' AND r.kind='files' AND r.state='committed'
       AND m.owner_id IS ? AND (m.deleted_at IS NULL OR m.deleted_at>0) AND m.status<>'uploading'
       AND m.filename GLOB '20????????????.mp3' AND m.id>?
     ORDER BY m.id LIMIT 501`,
    )
    .bind(user.id, ownerOf(user), after)
    .all<DowayImportEntry & { trashed: number }>();
  const items = await visibleImports(db, user, results.slice(0, 500));
  return { items, next: results.length > items.length ? items.at(-1)?.id : undefined };
}
