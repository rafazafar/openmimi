import { env } from "cloudflare:workers";
import type { Status } from "../../shared/meetings";

type Seed = {
  ownerId?: string | null;
  folderId?: string | null;
  everyone?: number;
  status?: Status;
  run?: string;
  title?: string;
  filename?: string;
  contentType?: string;
  createdAt?: number;
};

/** Return a statement so tests can include related rows in the same transaction. */
export function meetingRow(id: string, seed: Seed = {}) {
  return env.DB.prepare(
    `INSERT INTO meetings
    (id, filename, language, status, content_type, size, created_at, folder_id, owner_id, everyone, run_id, title)
    VALUES (?, ?, 'en', ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id,
    seed.filename ?? "talk.mp3",
    seed.status ?? "ready",
    seed.contentType ?? "audio/mpeg",
    seed.createdAt ?? Date.now(),
    seed.folderId ?? null,
    seed.ownerId ?? null,
    seed.everyone ?? 0,
    seed.run ?? null,
    seed.title ?? null,
  );
}
