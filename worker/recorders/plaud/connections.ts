import { defaultPlaudSyncOptions, type PlaudSyncOptions } from "../../../shared/recorders/connections";
import { object } from "../../../shared/recorders/normalize";
import type { User } from "../../auth";
import { RecorderError } from "../body";
import { identifier, seal, type Ring } from "../crypto";
import { destination } from "../validation";
import type { PlaudOAuthStateConfig, PlaudOAuthTokenBundle } from "./types";

export function parsePlaudSyncOptions(input: unknown, base = defaultPlaudSyncOptions): PlaudSyncOptions {
  if (input == null) return { ...base };
  let raw: Record<string, unknown>;
  try {
    raw = object(input);
  } catch {
    throw new RecorderError(400, "invalid_connection", "Invalid Plaud sync options.");
  }
  const initialLookbackDays =
    "initialLookbackDays" in raw ? Number(raw.initialLookbackDays) : base.initialLookbackDays;
  if (!Number.isSafeInteger(initialLookbackDays) || initialLookbackDays < 1 || initialLookbackDays > 365) {
    throw new RecorderError(400, "invalid_connection", "Initial lookback must be between 1 and 365 days.");
  }
  const preferOpenMimiTranscription =
    "preferOpenMimiTranscription" in raw ? raw.preferOpenMimiTranscription : base.preferOpenMimiTranscription;
  if (typeof preferOpenMimiTranscription !== "boolean") {
    throw new RecorderError(400, "invalid_connection", "Invalid transcription preference.");
  }
  return { initialLookbackDays, preferOpenMimiTranscription };
}

type ConnectionInfo = { accountId: string | null; accountLabel: string | null; origin: string; now: number };
export async function saveConnection(
  env: Env,
  user: User,
  config: PlaudOAuthStateConfig,
  bundle: PlaudOAuthTokenBundle,
  ring: Ring,
  { accountId, accountLabel, origin, now }: ConnectionInfo,
) {
  const id = config.connectionId ?? identifier("rc");
  if (config.connectionId) {
    const existing = await env.DB.prepare(
      "SELECT id FROM recorder_connections WHERE id = ? AND user_id = ? AND provider = 'plaud'",
    )
      .bind(id, user.id)
      .first();
    if (!existing) throw new RecorderError(404, "connection_not_found", "Plaud connection no longer exists.");
  } else {
    await destination(env.DB, user, config.folderId);
  }
  const sealed = await seal(
    ring,
    { id, user_id: user.id, provider: "plaud" },
    "credentials",
    JSON.stringify(bundle),
  );
  if (config.connectionId) {
    await env.DB.prepare(
      `UPDATE recorder_connections
      SET auth_mode = 'oauth',
          credentials_ciphertext = ?,
          credentials_iv = ?,
          credentials_key_id = ?,
          last_sync_at = CASE WHEN account_id = ? THEN last_sync_at END,
          last_sync_summary = CASE WHEN account_id = ? THEN last_sync_summary END,
          plaud_progress = CASE WHEN account_id = ? THEN plaud_progress END,
          account_id = ?,
          account_label = ?,
          token_expires_at = ?,
          oauth_origin = ?,
          auto_sync = ?,
          sync_options = ?,
          status = 'active',
          last_error = NULL,
          last_error_detail = NULL,
          updated_at = ?,
          revision = revision + 1,
          ingest_revision = ingest_revision + 1
      WHERE id = ? AND user_id = ?`,
    )
      .bind(
        sealed.ciphertext,
        sealed.iv,
        sealed.keyId,
        accountId,
        accountId,
        accountId,
        accountId,
        accountLabel,
        bundle.expiresAt,
        origin,
        Number(config.autoSync),
        JSON.stringify(config.syncOptions),
        now,
        id,
        user.id,
      )
      .run();
    return { connectionId: id, reconnected: true };
  }

  await env.DB.prepare(
    `INSERT INTO recorder_connections (
      id, user_id, label, provider, paths, folder_id, audio_hosts, local, unofficial, experimental,
      credentials_ciphertext, credentials_iv, credentials_key_id,
      auth_mode, account_id, account_label, token_expires_at, oauth_origin, auto_sync, sync_options,
      status, created_at, updated_at
    ) VALUES (?, ?, ?, 'plaud', '["plaud-mcp"]', ?, '[]', 0, 0, 0, ?, ?, ?, 'oauth', ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
  )
    .bind(
      id,
      user.id,
      config.label,
      config.folderId,
      sealed.ciphertext,
      sealed.iv,
      sealed.keyId,
      accountId,
      accountLabel,
      bundle.expiresAt,
      origin,
      Number(config.autoSync),
      JSON.stringify(config.syncOptions),
      now,
      now,
    )
    .run();

  return { connectionId: id, reconnected: false };
}

export async function connectionConfig(env: Env, user: User, input: unknown): Promise<PlaudOAuthStateConfig> {
  let raw: Record<string, unknown> = {};
  if (input != null) {
    try {
      raw = object(input);
    } catch {
      throw new RecorderError(400, "invalid_connection", "Invalid Plaud OAuth request.");
    }
  }

  let connectionId: string | undefined;
  let existingLabel: string | undefined;
  let existingFolderId: string | null = null;
  let existingAutoSync = true;
  let existingSyncOptions = defaultPlaudSyncOptions;

  if (typeof raw.connectionId === "string" && raw.connectionId.trim()) {
    connectionId = raw.connectionId.trim();
    const row = await env.DB.prepare(
      "SELECT id, label, folder_id, auto_sync, sync_options FROM recorder_connections WHERE id = ? AND user_id = ? AND provider = 'plaud'",
    )
      .bind(connectionId, user.id)
      .first<{
        id: string;
        label: string;
        folder_id: string | null;
        auto_sync: number;
        sync_options: string | null;
      }>();
    if (!row) {
      throw new RecorderError(404, "connection_not_found", "Plaud connection not found.");
    }
    existingLabel = row.label;
    existingFolderId = row.folder_id;
    existingAutoSync = !!row.auto_sync;
    if (row.sync_options) {
      try {
        existingSyncOptions = parsePlaudSyncOptions(JSON.parse(row.sync_options));
      } catch {
        existingSyncOptions = defaultPlaudSyncOptions;
      }
    }
  }

  const labelRaw = typeof raw.label === "string" ? raw.label.trim() : (existingLabel ?? "Plaud");
  if (!labelRaw || labelRaw.length > 100 || /[\x00-\x1f\x7f-\x9f]/.test(labelRaw)) {
    throw new RecorderError(400, "invalid_connection", "Enter a valid connection name.");
  }
  const folderId =
    "folderId" in raw
      ? raw.folderId === null || raw.folderId === ""
        ? null
        : typeof raw.folderId === "string"
          ? raw.folderId.trim()
          : (() => {
              throw new RecorderError(400, "invalid_connection", "Invalid destination folder.");
            })()
      : existingFolderId;
  await destination(env.DB, user, folderId);

  const autoSync = "autoSync" in raw ? Boolean(raw.autoSync) : existingAutoSync;
  const syncOptions = parsePlaudSyncOptions(raw.syncOptions, existingSyncOptions);

  return { connectionId, label: labelRaw, folderId, autoSync, syncOptions };
}
