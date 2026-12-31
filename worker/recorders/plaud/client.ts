import { keyring, open, seal, type Envelope, type Ring } from "../crypto";
import type { PlaudOAuthMetadata, PlaudOAuthDeps, PlaudDcrClient } from "./types";
import { registerClient } from "./provider";

export function callbackUri(origin: string): string {
  return `${origin}/api/integrations/plaud/callback`;
}

type ClientRow = {
  origin: string;
  client_id: string;
  client_secret_ciphertext: string | null;
  client_secret_iv: string | null;
  client_secret_key_id: string | null;
  redirect_uri: string;
  token_endpoint: string;
  authorization_endpoint: string;
  registration_endpoint: string | null;
  resource: string | null;
};

export async function invalidatePlaudClient(env: Env, origin: string): Promise<void> {
  await env.DB.prepare("DELETE FROM plaud_oauth_clients WHERE origin = ?").bind(origin).run();
}

export async function getOrRegisterPlaudClient(
  env: Env,
  origin: string,
  metadata: PlaudOAuthMetadata,
  options: { forceReregister?: boolean; deps?: PlaudOAuthDeps } = {},
): Promise<PlaudDcrClient> {
  const redirectUri = callbackUri(origin);
  const ring = await keyring(env);
  const binding = { user_id: "oauth", id: origin, provider: "plaud" };

  if (!options.forceReregister) {
    const cached = await cachedClient(env, origin);
    if (
      cached &&
      cached.redirect_uri === redirectUri &&
      cached.token_endpoint === metadata.tokenEndpoint &&
      cached.authorization_endpoint === metadata.authorizationEndpoint
    ) {
      const clientSecret = await clientSecretFor(ring, cached);
      return {
        origin,
        clientId: cached.client_id,
        clientSecret,
        redirectUri: cached.redirect_uri,
        authorizationServer: metadata.authorizationServer,
        tokenEndpoint: cached.token_endpoint,
        authorizationEndpoint: cached.authorization_endpoint,
      };
    }
  }

  const { clientId, clientSecret, authMethod } = await registerClient(
    options.deps?.http ?? fetch,
    metadata,
    redirectUri,
  );
  const sealedSecret: Envelope | null = clientSecret
    ? await seal(ring, binding, "oauth_client_secret", clientSecret)
    : null;
  const now = (options.deps?.now ?? Date.now)();

  await env.DB.prepare(
    `INSERT INTO plaud_oauth_clients (
      origin, redirect_uri, authorization_endpoint, token_endpoint, registration_endpoint, resource,
      client_id, client_secret_ciphertext, client_secret_iv, client_secret_key_id,
      token_endpoint_auth_method, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(origin) DO UPDATE SET
      redirect_uri = excluded.redirect_uri,
      authorization_endpoint = excluded.authorization_endpoint,
      token_endpoint = excluded.token_endpoint,
      registration_endpoint = excluded.registration_endpoint,
      resource = excluded.resource,
      client_id = excluded.client_id,
      client_secret_ciphertext = excluded.client_secret_ciphertext,
      client_secret_iv = excluded.client_secret_iv,
      client_secret_key_id = excluded.client_secret_key_id,
      token_endpoint_auth_method = excluded.token_endpoint_auth_method,
      updated_at = excluded.updated_at`,
  )
    .bind(
      origin,
      redirectUri,
      metadata.authorizationEndpoint,
      metadata.tokenEndpoint,
      metadata.registrationEndpoint,
      metadata.resource,
      clientId,
      sealedSecret?.ciphertext ?? null,
      sealedSecret?.iv ?? null,
      sealedSecret?.keyId ?? null,
      authMethod,
      now,
    )
    .run();

  return {
    origin,
    clientId,
    clientSecret,
    redirectUri,
    authorizationServer: metadata.authorizationServer,
    tokenEndpoint: metadata.tokenEndpoint,
    authorizationEndpoint: metadata.authorizationEndpoint,
  };
}

export function cachedClient(env: Env, origin: string) {
  return env.DB.prepare("SELECT * FROM plaud_oauth_clients WHERE origin = ?").bind(origin).first<ClientRow>();
}

export async function clientSecretFor(ring: Ring, client: ClientRow) {
  if (!client.client_secret_ciphertext || !client.client_secret_iv || !client.client_secret_key_id)
    return null;
  return open(ring, { user_id: "oauth", id: client.origin, provider: "plaud" }, "oauth_client_secret", {
    ciphertext: client.client_secret_ciphertext,
    iv: client.client_secret_iv,
    keyId: client.client_secret_key_id,
  });
}
