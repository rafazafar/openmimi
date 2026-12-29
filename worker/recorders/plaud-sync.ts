import {
  defaultPlaudSyncOptions,
  type Failure,
  type PlaudSyncOptions,
  type SyncSummary,
} from "../../shared/recorders/connections";
import { UpstreamError } from "../../shared/recorders/http";
import { normalizeRecording, recording } from "../../shared/recorders/normalize";
import type { HttpTransport } from "../../shared/recorders/ports";
import type { NormalizedAudio } from "../../shared/recorders/types";
import { PLAUD_MCP } from "../../shared/recorders/providers/plaud/adapter";
import {
  createPlaudMcpClient,
  PlaudMcpError,
  type PlaudFileDetail,
} from "../../shared/recorders/providers/plaud/client";
import type { User } from "../auth";
import { classify, limited, RecorderError } from "./body";
import { principal, type Source } from "./config";
import { asSource, disconnect, owned } from "./connections";
import { ingest, ingestPresignedAudio } from "./media";
import {
  getFreshPlaudAccessToken,
  parsePlaudSyncOptions,
  PlaudReconnectRequiredError,
  type PlaudOAuthDeps,
} from "./plaud-oauth";
import { digest, identity } from "./store";

const DAY_MS = 24 * 60 * 60 * 1000;
const POLL_INTERVAL_MS = 14 * 60 * 1000;
const MAX_PAGES_PER_SYNC = 10;
const PAGE_SIZE = 20;

export function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function plaudDateWindow(
  lastSyncAt: number | null,
  syncOptions: PlaudSyncOptions,
  now = Date.now(),
): { dateFrom: string; dateTo: string } {
  const dateTo = utcDate(now + DAY_MS);
  const dateFrom =
    lastSyncAt != null
      ? utcDate(lastSyncAt - DAY_MS)
      : utcDate(now - syncOptions.initialLookbackDays * DAY_MS);
  return { dateFrom, dateTo };
}

type SyncDeps = PlaudOAuthDeps & {
  audioHttp?: HttpTransport;
};

async function isAlreadyCommitted(
  db: D1Database,
  userId: string,
  connectionId: string,
  externalId: string,
): Promise<boolean> {
  const hash = await digest(externalId);
  const existing = await db
    .prepare(
      `SELECT 1 FROM recorder_items WHERE ${identity} AND state = 'committed' AND meeting_id IS NOT NULL`,
    )
    .bind(userId, "plaud", connectionId, "files", hash)
    .first();
  return existing !== null;
}

async function importSinglePlaudFile(
  env: Env,
  source: Source,
  user: User,
  jobId: string,
  client: ReturnType<typeof createPlaudMcpClient>,
  fileId: string,
  syncOptions: PlaudSyncOptions,
  deps: SyncDeps,
): Promise<"imported" | "existing" | "skipped"> {
  if (await isAlreadyCommitted(env.DB, user.id, source.id, fileId)) {
    return "existing";
  }

  let detail: PlaudFileDetail = await client.getFile(fileId);
  let segments = [] as Awaited<ReturnType<typeof client.getTranscript>>;
  let summary = null as Awaited<ReturnType<typeof client.getNote>>;

  const wantPlaudText = !syncOptions.preferOpenMimiTranscription || !detail.presignedAudioUrl;
  if (wantPlaudText) {
    if (detail.hasTranscript) {
      segments = await client.getTranscript(fileId).catch((error) => {
        if (
          error instanceof PlaudMcpError &&
          (error.kind === "unauthorized" || error.kind === "rate_limited")
        ) {
          throw error;
        }
        return [];
      });
    }
    if (detail.hasNote) {
      summary = await client.getNote(fileId, detail.name).catch((error) => {
        if (
          error instanceof PlaudMcpError &&
          (error.kind === "unauthorized" || error.kind === "rate_limited")
        ) {
          throw error;
        }
        return null;
      });
    }
  }

  const audioMarker: NormalizedAudio | undefined = detail.presignedAudioUrl
    ? {
        kind: "url",
        url: detail.presignedAudioUrl,
        expiresAt: Date.now() + 60_000,
        refresh: async () => {
          throw new Error("Refresh handled by sync caller.");
        },
      }
    : undefined;

  if (!detail.presignedAudioUrl && !segments.length && !summary) {
    return "skipped";
  }

  const { audio: _unusedAudio, ...baseRecord } = recording(
    "plaud",
    "files",
    detail.id,
    detail.name,
    detail.createdAt,
    {
      segments: syncOptions.preferOpenMimiTranscription && detail.presignedAudioUrl ? [] : segments,
      summary: syncOptions.preferOpenMimiTranscription && detail.presignedAudioUrl ? null : summary,
      duration: detail.durationSeconds ?? undefined,
    },
    audioMarker,
  );

  if (detail.presignedAudioUrl) {
    const attemptStream = async (url: string) =>
      ingestPresignedAudio(env, source, user, jobId, baseRecord, url, {
        http: deps.audioHttp ?? deps.http,
        contentType: detail.contentType,
        filename: detail.filename,
      });

    let result;
    try {
      result = await attemptStream(detail.presignedAudioUrl);
    } catch (error) {
      if (error instanceof UpstreamError && (error.status === 401 || error.status === 403)) {
        detail = await client.getFile(fileId);
        if (!detail.presignedAudioUrl) throw error;
        result = await attemptStream(detail.presignedAudioUrl);
      } else {
        throw error;
      }
    }
    if (result.status === "pending") throw new Error("Concurrent import.");
    return result.status === "created" || result.status === "enriched"
      ? "imported"
      : result.status === "existing"
        ? "existing"
        : "skipped";
  }

  if (!baseRecord.segments.length && !baseRecord.summary) {
    return "skipped";
  }
  const result = await ingest(env, source, user, jobId, normalizeRecording(baseRecord));
  if (result.status === "pending") throw new Error("Concurrent import.");
  return result.status === "created" || result.status === "enriched"
    ? "imported"
    : result.status === "existing"
      ? "existing"
      : "skipped";
}

function safeErrorDetail(error: unknown): string {
  if (error instanceof PlaudReconnectRequiredError) return error.message;
  if (error instanceof PlaudMcpError) {
    if (error.kind === "rate_limited") return "Plaud rate limit reached. Sync will retry shortly.";
    if (error.kind === "unauthorized") return "Plaud authorization failed. Reconnect your Plaud account.";
    if (error.kind === "transient") return "Plaud service temporarily unavailable.";
    return "Plaud request failed.";
  }
  if (error instanceof RecorderError) return error.message;
  return "Plaud sync failed. Will retry automatically.";
}

export async function syncPlaudOAuthConnection(
  env: Env,
  connectionId: string,
  userId: string,
  jobId: string,
  deps: SyncDeps = {},
): Promise<SyncSummary> {
  const now = (deps.now ?? Date.now)();
  const row = await owned(env, connectionId, userId);
  if (row.auth_mode !== "oauth") {
    throw new RecorderError(409, "not_oauth_connection", "Connection does not use Plaud OAuth.");
  }
  if (row.status === "needs_reconnect") {
    throw new PlaudReconnectRequiredError();
  }

  const syncOptions = row.sync_options
    ? parsePlaudSyncOptions(JSON.parse(row.sync_options))
    : defaultPlaudSyncOptions;
  const source = asSource(row);
  const user = await principal(env, source);

  await env.DB.prepare(
    `UPDATE recorder_connections
    SET status = 'syncing', updated_at = ?
    WHERE id = ? AND user_id = ? AND auth_mode = 'oauth' AND status <> 'needs_reconnect'`,
  )
    .bind(now, connectionId, userId)
    .run();

  let lastAccessToken: string | undefined;
  const client = createPlaudMcpClient({
    endpoint: deps.mcpEndpoint ?? PLAUD_MCP,
    http: deps.http,
    getAccessToken: async () => {
      const token = await getFreshPlaudAccessToken(env, connectionId, userId, { deps });
      lastAccessToken = token;
      return token;
    },
    refreshAccessToken: async () => {
      const token = await getFreshPlaudAccessToken(env, connectionId, userId, {
        force: true,
        failedAccessToken: lastAccessToken,
        deps,
      });
      lastAccessToken = token;
      return token;
    },
  });

  // Keep the same window across jobs, even when a backfill crosses midnight.
  const progress: { dateFrom: string; dateTo: string; startedAt: number; page: number; cursor?: string } =
    row.plaud_progress
      ? JSON.parse(row.plaud_progress)
      : {
          ...plaudDateWindow(row.last_sync_at, syncOptions, now),
          startedAt: now,
          page: 1,
        };
  const { dateFrom, dateTo, startedAt } = progress;
  let imported = 0;
  let existing = 0;
  let skipped = 0;
  let failed = 0;
  let lastItemError: string | null = null;
  let completedAllPages = false;
  let { page, cursor } = progress;

  try {
    for (let i = 0; i < MAX_PAGES_PER_SYNC; i++) {
      const listing = await client.listFiles(
        { dateFrom, dateTo, page, pageSize: PAGE_SIZE, cursor },
        undefined,
      );
      for (const item of listing.files) {
        try {
          const outcome = await importSinglePlaudFile(
            env,
            source,
            user,
            jobId,
            client,
            item.id,
            syncOptions,
            deps,
          );
          if (outcome === "imported") imported++;
          else if (outcome === "existing") existing++;
          else skipped++;
        } catch (error) {
          if (
            error instanceof PlaudReconnectRequiredError ||
            (error instanceof PlaudMcpError &&
              (error.kind === "unauthorized" || error.kind === "rate_limited"))
          ) {
            throw error;
          }
          failed++;
          lastItemError = safeErrorDetail(error);
        }
      }
      if (!listing.hasMore) {
        completedAllPages = true;
        break;
      }
      if (listing.nextCursor) {
        if (listing.nextCursor === cursor) throw new Error("Plaud repeated a page.");
        cursor = listing.nextCursor;
      } else if (listing.nextPage) {
        page = listing.nextPage;
      } else {
        throw new Error("Missing Plaud page.");
      }
    }

    const finishedAt = (deps.now ?? Date.now)();
    const summary: SyncSummary = { imported, existing, skipped, failed, at: finishedAt };
    const advanceCursor = completedAllPages && failed === 0;
    const nextStatus = failed > 0 && imported === 0 ? "error" : "active";
    const nextError: Failure | null = failed > 0 && imported === 0 ? "unavailable" : null;

    await env.DB.prepare(
      `UPDATE recorder_connections
      SET status = ?,
          last_sync_at = CASE WHEN ? = 1 THEN ? ELSE last_sync_at END,
          plaud_progress = ?,
          last_sync_summary = ?,
          last_error = ?,
          last_error_detail = ?,
          updated_at = ?
      WHERE id = ? AND user_id = ? AND ingest_revision = ? AND auth_mode = 'oauth' AND status <> 'needs_reconnect'`,
    )
      .bind(
        nextStatus,
        Number(advanceCursor),
        startedAt,
        failed
          ? row.plaud_progress
          : completedAllPages
            ? null
            : JSON.stringify({ dateFrom, dateTo, startedAt, page, cursor }),
        JSON.stringify(summary),
        nextError,
        failed > 0 ? lastItemError : null,
        finishedAt,
        connectionId,
        userId,
        row.ingest_revision,
      )
      .run();

    return summary;
  } catch (error) {
    const failedAt = (deps.now ?? Date.now)();
    if (error instanceof PlaudReconnectRequiredError) {
      throw error;
    }
    const detail = safeErrorDetail(error);
    const code: Failure =
      error instanceof PlaudMcpError && error.kind === "rate_limited"
        ? "rate_limited"
        : error instanceof PlaudMcpError && error.kind === "unauthorized"
          ? "invalid_grant"
          : (() => {
              const c = classify(error);
              return c === "configuration_changed" ? "unavailable" : c;
            })();
    const status = code === "invalid_grant" ? "needs_reconnect" : "error";
    await env.DB.prepare(
      `UPDATE recorder_connections
      SET status = ?,
          last_error = ?,
          last_error_detail = ?,
          updated_at = ?
      WHERE id = ? AND user_id = ? AND ingest_revision = ? AND auth_mode = 'oauth' AND status <> 'needs_reconnect'`,
    )
      .bind(status, code, detail.slice(0, 300), failedAt, connectionId, userId, row.ingest_revision)
      .run();
    throw error;
  } finally {
    await client.close();
  }
}

export async function testPlaudOAuthConnection(
  env: Env,
  connectionId: string,
  userId: string,
  signal?: AbortSignal,
  deps: PlaudOAuthDeps = {},
): Promise<void> {
  let lastToken: string | undefined;
  const client = createPlaudMcpClient({
    endpoint: deps.mcpEndpoint ?? PLAUD_MCP,
    http: deps.http,
    getAccessToken: async () => {
      const token = await getFreshPlaudAccessToken(env, connectionId, userId, { deps });
      lastToken = token;
      return token;
    },
    refreshAccessToken: async () => {
      const token = await getFreshPlaudAccessToken(env, connectionId, userId, {
        force: true,
        failedAccessToken: lastToken,
        deps,
      });
      lastToken = token;
      return token;
    },
  });
  try {
    const profile = await client.getCurrentUser(signal);
    if (profile.id || profile.label) {
      await env.DB.prepare(
        `UPDATE recorder_connections
        SET account_id = COALESCE(?, account_id),
            account_label = COALESCE(?, account_label)
        WHERE id = ? AND user_id = ? AND auth_mode = 'oauth'`,
      )
        .bind(profile.id, profile.label, connectionId, userId)
        .run();
    }
  } finally {
    await client.close();
  }
}

export type EnqueuePlaudFn = (env: Env, source: Source) => Promise<string | null>;

export async function triggerPlaudSync(
  env: Env,
  user: User,
  connectionId: string,
  enqueuePlaud: EnqueuePlaudFn,
  options: { skipRateLimit?: boolean } = {},
): Promise<{ jobId: string; status: "syncing" }> {
  const row = await owned(env, connectionId, user.id);
  if (row.auth_mode !== "oauth") {
    throw new RecorderError(409, "not_oauth_connection", "Connection does not use Plaud OAuth.");
  }
  if (row.status === "needs_reconnect") {
    throw new PlaudReconnectRequiredError();
  }
  if (!options.skipRateLimit) {
    const { success } = await env.RECORDER_LIMIT.limit({ key: `plaud-sync/${user.id}/${connectionId}` });
    if (!success) throw limited();
  }
  const source = asSource(row);
  const jobId = await enqueuePlaud(env, source);
  if (!jobId) {
    throw new RecorderError(409, "sync_in_progress", "Plaud sync is already running.");
  }
  await env.DB.prepare(
    `UPDATE recorder_connections SET status = 'syncing', updated_at = ?
    WHERE id = ? AND user_id = ? AND auth_mode = 'oauth' AND status <> 'needs_reconnect'
    AND EXISTS (SELECT 1 FROM recorder_jobs WHERE id = ? AND state IN ('queued','running'))`,
  )
    .bind(Date.now(), connectionId, user.id, jobId)
    .run();
  return { jobId, status: "syncing" };
}

export async function pollPlaudConnections(
  env: Env,
  enqueuePlaud: EnqueuePlaudFn,
  now = Date.now(),
): Promise<{ queued: number; skipped: number }> {
  const cutoff = now - POLL_INTERVAL_MS;
  const rows = await env.DB.prepare(
    `SELECT id, user_id FROM recorder_connections
    WHERE provider = 'plaud'
      AND auth_mode = 'oauth'
      AND auto_sync = 1
      AND status IN ('active', 'ready', 'untested', 'error')
      AND (last_error IS NULL OR last_error <> 'invalid_grant')
      AND (last_sync_at IS NULL OR last_sync_at <= ?)
    ORDER BY COALESCE(last_sync_at, 0) ASC
    LIMIT 25`,
  )
    .bind(cutoff)
    .all<{ id: string; user_id: string }>();

  let queued = 0;
  let skipped = 0;
  for (const item of rows.results) {
    try {
      const row = await owned(env, item.id, item.user_id);
      const jobId = await enqueuePlaud(env, asSource(row));
      if (jobId) queued++;
      else skipped++;
    } catch {
      skipped++;
    }
  }
  return { queued, skipped };
}

export async function disconnectPlaudOAuth(env: Env, user: User, connectionId: string): Promise<void> {
  const row = await owned(env, connectionId, user.id);
  await disconnect(env, row);
}
