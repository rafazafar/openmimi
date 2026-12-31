import { RecorderError } from "../body";
import { keyring, open, type Envelope } from "../crypto";
import type { PlaudOAuthStateConfig } from "./types";

const STATE_TTL_MS = 10 * 60 * 1000;

type StateRow = {
  state_hash: string;
  user_id: string;
  origin: string;
  code_verifier_ciphertext: string;
  code_verifier_iv: string;
  code_verifier_key_id: string;
  config: string;
  expires_at: number;
};

export async function saveState(
  env: Env,
  userId: string,
  origin: string,
  stateHash: string,
  sealedVerifier: Envelope,
  config: PlaudOAuthStateConfig,
  now: number,
) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM plaud_oauth_states WHERE expires_at < ?").bind(now),
    env.DB.prepare(
      `INSERT INTO plaud_oauth_states (
        state_hash, user_id, origin, code_verifier_ciphertext, code_verifier_iv, code_verifier_key_id, config, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      stateHash,
      userId,
      origin,
      sealedVerifier.ciphertext,
      sealedVerifier.iv,
      sealedVerifier.keyId,
      JSON.stringify(config),
      now,
      now + STATE_TTL_MS,
    ),
  ]);
}

export async function consumeState(env: Env, userId: string, origin: string, stateHash: string, now: number) {
  const consumed = await env.DB.prepare(
    "DELETE FROM plaud_oauth_states WHERE state_hash = ? AND user_id = ? AND expires_at > ? RETURNING *",
  )
    .bind(stateHash, userId, now)
    .first<StateRow>();
  if (!consumed || consumed.origin !== origin) {
    throw new RecorderError(400, "invalid_oauth_state", "Plaud sign-in expired or was already used.");
  }

  const ring = await keyring(env);
  const verifier = await open(ring, { user_id: userId, id: stateHash, provider: "plaud" }, "oauth_verifier", {
    ciphertext: consumed.code_verifier_ciphertext,
    iv: consumed.code_verifier_iv,
    keyId: consumed.code_verifier_key_id,
  });
  const config = JSON.parse(consumed.config) as PlaudOAuthStateConfig;
  return { config, verifier, ring };
}
