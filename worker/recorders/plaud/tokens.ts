import { RecorderError } from "../body";
import { keyring, open, seal } from "../crypto";
import { type PlaudOAuthTokenBundle, isPlaudOAuthBundle } from "./types";

type OAuthConnRow = {
  id: string;
  user_id: string;
  provider: string;
  auth_mode: string;
  oauth_origin: string | null;
  token_expires_at: number | null;
  credentials_ciphertext: string | null;
  credentials_iv: string | null;
  credentials_key_id: string | null;
  status: string;
  revision: number;
};

export async function readOAuthBundle(
  env: Env,
  connectionId: string,
  userId: string,
): Promise<{ row: OAuthConnRow; bundle: PlaudOAuthTokenBundle } | null> {
  const row = await env.DB.prepare(
    `SELECT id, user_id, provider, auth_mode, oauth_origin, token_expires_at,
      credentials_ciphertext, credentials_iv, credentials_key_id, status, revision
    FROM recorder_connections
    WHERE id = ? AND user_id = ? AND provider = 'plaud' AND auth_mode = 'oauth'`,
  )
    .bind(connectionId, userId)
    .first<OAuthConnRow>();
  if (!row || !row.credentials_ciphertext || !row.credentials_iv || !row.credentials_key_id) {
    return null;
  }
  const ring = await keyring(env);
  const raw = await open(ring, row, "credentials", {
    ciphertext: row.credentials_ciphertext,
    iv: row.credentials_iv,
    keyId: row.credentials_key_id,
  });
  const parsed: unknown = JSON.parse(raw);
  if (!isPlaudOAuthBundle(parsed)) {
    throw new RecorderError(503, "decryption_failed", "Corrupt Plaud OAuth credentials.");
  }
  return { row, bundle: parsed };
}

export async function markNeedsReconnect(
  env: Env,
  row: Pick<OAuthConnRow, "id" | "user_id" | "revision">,
  detail: string,
  now: number,
) {
  await env.DB.prepare(
    `UPDATE recorder_connections
    SET status = 'needs_reconnect',
        last_error = 'invalid_grant',
        last_error_detail = ?,
        token_expires_at = 0,
        updated_at = ?
    WHERE id = ? AND user_id = ? AND auth_mode = 'oauth' AND revision = ?`,
  )
    .bind(detail.slice(0, 300), now, row.id, row.user_id, row.revision)
    .run();
}

export async function saveTokens(
  env: Env,
  row: OAuthConnRow,
  updatedBundle: PlaudOAuthTokenBundle,
  now: number,
) {
  const sealed = await seal(await keyring(env), row, "credentials", JSON.stringify(updatedBundle));
  await env.DB.prepare(
    `UPDATE recorder_connections
    SET credentials_ciphertext = ?,
        credentials_iv = ?,
        credentials_key_id = ?,
        token_expires_at = ?,
        status = CASE WHEN status IN ('needs_reconnect', 'error') THEN 'active' ELSE status END,
        last_error = CASE WHEN last_error = 'invalid_grant' THEN NULL ELSE last_error END,
        last_error_detail = CASE WHEN last_error = 'invalid_grant' THEN NULL ELSE last_error_detail END,
        updated_at = ?
    WHERE id = ? AND user_id = ? AND auth_mode = 'oauth' AND credentials_iv = ?`,
  )
    .bind(
      sealed.ciphertext,
      sealed.iv,
      sealed.keyId,
      updatedBundle.expiresAt,
      now,
      row.id,
      row.user_id,
      row.credentials_iv,
    )
    .run();
}
