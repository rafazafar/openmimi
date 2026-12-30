import type { DowayImportEntry } from "../../shared/recorders/connections";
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
    .prepare("SELECT state, result FROM recorder_jobs WHERE id=? AND user_id=?")
    .bind(id, user.id)
    .first<{ state: string; result: string | null }>();
  if (!row) return null;
  const result: { items?: IngestResult[] } | null = row.result && JSON.parse(row.result);
  for (const item of result?.items ?? [])
    if (item.id && !(await accessible(db, user, item.id))) delete item.id;
  return { state: row.state, result };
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
  const items = results.slice(0, 500).map(({ trashed, ...row }) => {
    if (trashed) row.inTrash = true;
    return row;
  });
  if (items.some((item) => item.folderId)) {
    const access = await reach(db, user);
    for (const item of items) if (item.folderId && !folderLevel(access, item.folderId)) item.folderId = null;
  }
  return { items, next: results.length > items.length ? items.at(-1)?.id : undefined };
}
