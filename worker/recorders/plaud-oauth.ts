import { defaultPlaudSyncOptions, type PlaudSyncOptions } from "../../shared/recorders/connections";
import { bounded, decode, https } from "../../shared/recorders/http";
import { object } from "../../shared/recorders/normalize";
import type { HttpTransport } from "../../shared/recorders/ports";
import { PLAUD_MCP } from "../../shared/recorders/providers/plaud/adapter";
import { createPlaudMcpClient } from "../../shared/recorders/providers/plaud/client";
import type { User } from "../auth";
import { bad } from "../http";
import { RecorderError } from "./body";
import { identifier, keyring, open, proof, seal, tokenHash, type Envelope } from "./crypto";
import { destination } from "./validation";

export const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;
const encoder = new TextEncoder();

export type PlaudOAuthTokenBundle = {
  accessToken: string;
  refreshToken: string | null;
  tokenType: string;
  scope: string | null;
  expiresAt: number;
  clientId: string;
  authorizationServer: string;
  tokenEndpoint: string;
};

export type PlaudOAuthMetadata = {
  resource: string;
  authorizationServer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string | null;
  revocationEndpoint: string | null;
  scopesSupported: string[];
};

export type PlaudDcrClient = {
  origin: string;
  clientId: string;
  clientSecret: string | null;
  redirectUri: string;
  authorizationServer: string;
  tokenEndpoint: string;
  authorizationEndpoint: string;
};

export type PlaudOAuthStateConfig = {
  connectionId?: string;
  label: string;
  folderId: string | null;
  autoSync: boolean;
  syncOptions: PlaudSyncOptions;
};

export type PlaudOAuthDeps = {
  http?: HttpTransport;
  mcpEndpoint?: string;
  now?: () => number;
};

export type RefreshResult =
  | { ok: true; accessToken: string; expiresAt: number }
  | { ok: false; code: "needs_reconnect" | "unavailable" | "not_found"; message: string };

export class PlaudReconnectRequiredError extends RecorderError {
  constructor(message = "Your Plaud session expired. Reconnect your Plaud account.") {
    super(401, "invalid_grant", message);
  }
}

export function isPlaudOAuthBundle(value: unknown): value is PlaudOAuthTokenBundle {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.accessToken === "string" &&
    v.accessToken.length > 0 &&
    (v.refreshToken === null || typeof v.refreshToken === "string") &&
    typeof v.tokenType === "string" &&
    (v.scope === null || typeof v.scope === "string") &&
    typeof v.expiresAt === "number" &&
    Number.isFinite(v.expiresAt) &&
    typeof v.clientId === "string" &&
    v.clientId.length > 0 &&
    typeof v.authorizationServer === "string" &&
    typeof v.tokenEndpoint === "string"
  );
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier)));
  return { verifier, challenge: base64Url(digest) };
}

export function resolveOAuthOrigin(env: Env, requestOrigin: string): string {
  const candidate = (env.APP_URL || requestOrigin || "").trim();
  if (!candidate) throw bad("Set APP_URL to enable Plaud OAuth.", 503);
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw bad("Invalid APP_URL for Plaud OAuth.", 503);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!local) https(url.origin);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw bad("Use an HTTPS APP_URL for Plaud OAuth.", 503);
  }
  return url.origin;
}

export function callbackUri(origin: string): string {
  return `${origin}/api/integrations/plaud/callback`;
}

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

function parseResourceMetadataUrl(header: string | null): string | null {
  if (!header) return null;
  const match = /resource_metadata="([^"]+)"/i.exec(header);
  if (!match?.[1]) return null;
  return https(match[1]);
}

async function fetchJson(
  http: HttpTransport,
  url: string,
  init?: RequestInit,
): Promise<Record<string, unknown>> {
  const res = await http(https(url), {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    ...init,
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new RecorderError(
      502,
      "oauth_discovery_failed",
      `Plaud OAuth metadata request failed (${res.status}).`,
    );
  }
  const raw = JSON.parse(decode(await bounded(res.body, 262144)));
  return object(raw);
}

export async function discoverPlaudOAuth(deps: PlaudOAuthDeps = {}): Promise<PlaudOAuthMetadata> {
  const http = deps.http ?? fetch;
  const mcpUrl = new URL(https(deps.mcpEndpoint ?? PLAUD_MCP));
  const pathSuffix = mcpUrl.pathname === "/" ? "" : mcpUrl.pathname.replace(/\/$/, "");
  const candidates = [
    `${mcpUrl.origin}/.well-known/oauth-protected-resource${pathSuffix}`,
    ...(pathSuffix ? [`${mcpUrl.origin}/.well-known/oauth-protected-resource`] : []),
  ];

  let protectedMeta: Record<string, unknown> | null = null;
  for (const url of candidates) {
    const res = await http(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      protectedMeta = object(JSON.parse(decode(await bounded(res.body, 262144))));
      break;
    }
    await res.body?.cancel().catch(() => undefined);
  }

  if (!protectedMeta) {
    const probe = await http(mcpUrl.href, {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "openmimi", version: "1" },
        },
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    const metadataUrl = parseResourceMetadataUrl(probe.headers.get("WWW-Authenticate"));
    await probe.body?.cancel().catch(() => undefined);
    if (!metadataUrl) {
      throw new RecorderError(502, "oauth_discovery_failed", "Could not discover Plaud OAuth metadata.");
    }
    protectedMeta = await fetchJson(http, metadataUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
  }

  const servers = protectedMeta.authorization_servers;
  if (!Array.isArray(servers) || typeof servers[0] !== "string") {
    throw new RecorderError(
      502,
      "oauth_discovery_failed",
      "Plaud OAuth metadata missing authorization server.",
    );
  }
  const authorizationServer = https(servers[0]).replace(/\/$/, "");
  const asUrl = new URL(authorizationServer);
  const asPath = asUrl.pathname === "/" ? "" : asUrl.pathname.replace(/\/$/, "");
  const asCandidates = [
    `${asUrl.origin}/.well-known/oauth-authorization-server${asPath}`,
    `${authorizationServer}/.well-known/oauth-authorization-server`,
    `${authorizationServer}/.well-known/openid-configuration`,
  ];

  let asMeta: Record<string, unknown> | null = null;
  for (const url of new Set(asCandidates)) {
    const res = await http(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      asMeta = object(JSON.parse(decode(await bounded(res.body, 262144))));
      break;
    }
    await res.body?.cancel().catch(() => undefined);
  }
  if (!asMeta) {
    throw new RecorderError(
      502,
      "oauth_discovery_failed",
      "Could not fetch Plaud authorization server metadata.",
    );
  }

  const methods = asMeta.code_challenge_methods_supported;
  if (Array.isArray(methods) && !methods.includes("S256")) {
    throw new RecorderError(
      502,
      "oauth_discovery_failed",
      "Plaud OAuth server does not advertise PKCE S256.",
    );
  }
  if (typeof asMeta.authorization_endpoint !== "string" || typeof asMeta.token_endpoint !== "string") {
    throw new RecorderError(502, "oauth_discovery_failed", "Plaud OAuth metadata missing endpoints.");
  }

  const scopesRaw = protectedMeta.scopes_supported ?? asMeta.scopes_supported;
  const scopesSupported = Array.isArray(scopesRaw)
    ? scopesRaw.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : [];

  return {
    resource: typeof protectedMeta.resource === "string" ? https(protectedMeta.resource) : mcpUrl.href,
    authorizationServer,
    authorizationEndpoint: https(asMeta.authorization_endpoint),
    tokenEndpoint: https(asMeta.token_endpoint),
    registrationEndpoint:
      typeof asMeta.registration_endpoint === "string" ? https(asMeta.registration_endpoint) : null,
    revocationEndpoint:
      typeof asMeta.revocation_endpoint === "string" ? https(asMeta.revocation_endpoint) : null,
    scopesSupported,
  };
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
    const cached = await env.DB.prepare("SELECT * FROM plaud_oauth_clients WHERE origin = ?")
      .bind(origin)
      .first<ClientRow>();
    if (
      cached &&
      cached.redirect_uri === redirectUri &&
      cached.token_endpoint === metadata.tokenEndpoint &&
      cached.authorization_endpoint === metadata.authorizationEndpoint
    ) {
      const clientSecret =
        cached.client_secret_ciphertext && cached.client_secret_iv && cached.client_secret_key_id
          ? await open(ring, binding, "oauth_client_secret", {
              ciphertext: cached.client_secret_ciphertext,
              iv: cached.client_secret_iv,
              keyId: cached.client_secret_key_id,
            })
          : null;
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

  if (!metadata.registrationEndpoint) {
    throw new RecorderError(
      502,
      "oauth_registration_failed",
      "Plaud OAuth server does not advertise dynamic client registration.",
    );
  }
  const http = options.deps?.http ?? fetch;
  const regRes = await http(metadata.registrationEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      client_name: "OpenMimi",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  if (!regRes.ok) {
    await regRes.body?.cancel().catch(() => undefined);
    throw new RecorderError(
      502,
      "oauth_registration_failed",
      `Plaud dynamic client registration failed (${regRes.status}).`,
    );
  }
  const regBody = object(JSON.parse(decode(await bounded(regRes.body, 262144))));
  if (typeof regBody.client_id !== "string" || !regBody.client_id.trim()) {
    throw new RecorderError(502, "oauth_registration_failed", "Plaud registration returned no client_id.");
  }
  const clientId = regBody.client_id.trim();
  const clientSecret =
    typeof regBody.client_secret === "string" && regBody.client_secret.trim()
      ? regBody.client_secret.trim()
      : null;
  const authMethod =
    typeof regBody.token_endpoint_auth_method === "string" && regBody.token_endpoint_auth_method.trim()
      ? regBody.token_endpoint_auth_method.trim()
      : clientSecret
        ? "client_secret_post"
        : "none";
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

export async function startPlaudOAuth(
  env: Env,
  user: User,
  requestOrigin: string,
  input: unknown,
  deps: PlaudOAuthDeps = {},
): Promise<{ authorizeUrl: string; redirectUri: string }> {
  const now = (deps.now ?? Date.now)();
  const origin = resolveOAuthOrigin(env, requestOrigin);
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

  const metadata = await discoverPlaudOAuth(deps);
  const client = await getOrRegisterPlaudClient(env, origin, metadata, { deps });
  const ring = await keyring(env);
  const state = proof();
  const stateHash = await tokenHash(state);
  const { verifier, challenge } = await createPkcePair();
  const sealedVerifier = await seal(
    ring,
    { user_id: user.id, id: stateHash, provider: "plaud" },
    "oauth_verifier",
    verifier,
  );

  const config: PlaudOAuthStateConfig = {
    connectionId,
    label: labelRaw,
    folderId,
    autoSync,
    syncOptions,
  };

  await env.DB.batch([
    env.DB.prepare("DELETE FROM plaud_oauth_states WHERE expires_at < ?").bind(now),
    env.DB.prepare(
      `INSERT INTO plaud_oauth_states (
        state_hash, user_id, origin, code_verifier_ciphertext, code_verifier_iv, code_verifier_key_id, config, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      stateHash,
      user.id,
      origin,
      sealedVerifier.ciphertext,
      sealedVerifier.iv,
      sealedVerifier.keyId,
      JSON.stringify(config),
      now,
      now + STATE_TTL_MS,
    ),
  ]);

  const authorize = new URL(client.authorizationEndpoint);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("client_id", client.clientId);
  authorize.searchParams.set("redirect_uri", client.redirectUri);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "S256");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("resource", metadata.resource);
  if (metadata.scopesSupported.length) {
    authorize.searchParams.set("scope", metadata.scopesSupported.join(" "));
  }

  return { authorizeUrl: authorize.href, redirectUri: client.redirectUri };
}

type TokenEndpointResponse =
  | {
      ok: true;
      accessToken: string;
      refreshToken: string | null;
      tokenType: string;
      scope: string | null;
      expiresAt: number;
    }
  | { ok: false; status: number; error: string | null; description: string | null };

async function callTokenEndpoint(
  http: HttpTransport,
  tokenEndpoint: string,
  params: URLSearchParams,
  now: number,
): Promise<TokenEndpointResponse> {
  const res = await http(https(tokenEndpoint), {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: params.toString(),
    redirect: "manual",
    signal: AbortSignal.timeout(20000),
  });
  const text = decode(await bounded(res.body, 262144));
  let parsed: Record<string, unknown> = {};
  try {
    parsed = object(JSON.parse(text));
  } catch {
    parsed = {};
  }
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: typeof parsed.error === "string" ? parsed.error : null,
      description: typeof parsed.error_description === "string" ? parsed.error_description : null,
    };
  }
  if (typeof parsed.access_token !== "string" || !parsed.access_token.trim()) {
    return { ok: false, status: 502, error: "invalid_response", description: "Missing access_token." };
  }
  const expiresIn =
    typeof parsed.expires_in === "number" && Number.isFinite(parsed.expires_in) && parsed.expires_in > 0
      ? parsed.expires_in
      : 3600;
  return {
    ok: true,
    accessToken: parsed.access_token.trim(),
    refreshToken:
      typeof parsed.refresh_token === "string" && parsed.refresh_token.trim()
        ? parsed.refresh_token.trim()
        : null,
    tokenType:
      typeof parsed.token_type === "string" && parsed.token_type.trim() ? parsed.token_type : "Bearer",
    scope: typeof parsed.scope === "string" && parsed.scope.trim() ? parsed.scope.trim() : null,
    expiresAt: now + Math.max(60, expiresIn) * 1000,
  };
}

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

export async function completePlaudOAuth(
  env: Env,
  user: User,
  requestOrigin: string,
  params: { code?: string; state?: string; error?: string; errorDescription?: string },
  deps: PlaudOAuthDeps = {},
): Promise<{ connectionId: string; reconnected: boolean }> {
  const now = (deps.now ?? Date.now)();
  const origin = resolveOAuthOrigin(env, requestOrigin);
  if (params.error) {
    const code = params.error === "access_denied" ? "oauth_denied" : "oauth_error";
    throw new RecorderError(
      400,
      code,
      params.error === "access_denied"
        ? "Plaud sign-in was cancelled."
        : params.errorDescription || "Plaud sign-in failed.",
    );
  }
  if (!params.state || !params.code) {
    throw new RecorderError(400, "invalid_oauth_callback", "Missing OAuth code or state.");
  }

  const stateHash = await tokenHash(params.state);
  const consumed = await env.DB.prepare(
    "DELETE FROM plaud_oauth_states WHERE state_hash = ? AND user_id = ? AND expires_at > ? RETURNING *",
  )
    .bind(stateHash, user.id, now)
    .first<StateRow>();
  if (!consumed || consumed.origin !== origin) {
    throw new RecorderError(400, "invalid_oauth_state", "Plaud sign-in expired or was already used.");
  }

  const ring = await keyring(env);
  const verifier = await open(
    ring,
    { user_id: user.id, id: stateHash, provider: "plaud" },
    "oauth_verifier",
    {
      ciphertext: consumed.code_verifier_ciphertext,
      iv: consumed.code_verifier_iv,
      keyId: consumed.code_verifier_key_id,
    },
  );
  const config = JSON.parse(consumed.config) as PlaudOAuthStateConfig;
  const metadata = await discoverPlaudOAuth(deps);
  const client = await getOrRegisterPlaudClient(env, origin, metadata, { deps });
  const http = deps.http ?? fetch;

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: client.redirectUri,
    client_id: client.clientId,
    code_verifier: verifier,
    resource: metadata.resource,
  });
  if (client.clientSecret) body.set("client_secret", client.clientSecret);

  const tokenRes = await callTokenEndpoint(http, client.tokenEndpoint, body, now);
  if (!tokenRes.ok) {
    if (tokenRes.error === "invalid_client") {
      await invalidatePlaudClient(env, origin);
      throw new RecorderError(
        409,
        "invalid_client",
        "Plaud OAuth client registration expired. Click Sign in with Plaud again.",
      );
    }
    throw new RecorderError(
      502,
      "oauth_exchange_failed",
      tokenRes.description || "Could not exchange Plaud authorization code.",
    );
  }

  const mcpClient = createPlaudMcpClient({
    endpoint: deps.mcpEndpoint ?? PLAUD_MCP,
    http,
    getAccessToken: async () => tokenRes.accessToken,
  });
  let accountId: string | null = null;
  let accountLabel: string | null = null;
  try {
    const profile = await mcpClient.getCurrentUser();
    accountId = profile.id;
    accountLabel = profile.label;
  } finally {
    await mcpClient.close();
  }

  const bundle: PlaudOAuthTokenBundle = {
    accessToken: tokenRes.accessToken,
    refreshToken: tokenRes.refreshToken,
    tokenType: tokenRes.tokenType,
    scope: tokenRes.scope,
    expiresAt: tokenRes.expiresAt,
    clientId: client.clientId,
    authorizationServer: client.authorizationServer,
    tokenEndpoint: client.tokenEndpoint,
  };

  if (config.connectionId) {
    const existing = await env.DB.prepare(
      "SELECT id, revision, ingest_revision FROM recorder_connections WHERE id = ? AND user_id = ? AND provider = 'plaud'",
    )
      .bind(config.connectionId, user.id)
      .first<{ id: string; revision: number; ingest_revision: number }>();
    if (!existing) {
      throw new RecorderError(404, "connection_not_found", "Plaud connection no longer exists.");
    }
    const sealed = await seal(
      ring,
      { id: existing.id, user_id: user.id, provider: "plaud" },
      "credentials",
      JSON.stringify(bundle),
    );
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
        existing.id,
        user.id,
      )
      .run();
    return { connectionId: existing.id, reconnected: true };
  }

  await destination(env.DB, user, config.folderId);
  const id = identifier("rc");
  const sealed = await seal(
    ring,
    { id, user_id: user.id, provider: "plaud" },
    "credentials",
    JSON.stringify(bundle),
  );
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

async function readOAuthBundle(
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

export async function refreshPlaudTokenDirect(
  env: Env,
  connectionId: string,
  userId: string,
  options: { force?: boolean; failedAccessToken?: string; deps?: PlaudOAuthDeps } = {},
): Promise<RefreshResult> {
  const now = (options.deps?.now ?? Date.now)();
  const loaded = await readOAuthBundle(env, connectionId, userId);
  if (!loaded) {
    return { ok: false, code: "not_found", message: "Plaud OAuth connection not found." };
  }
  const { row, bundle } = loaded;
  const alreadyRotated =
    options.failedAccessToken != null &&
    bundle.accessToken !== options.failedAccessToken &&
    bundle.expiresAt > now + REFRESH_MARGIN_MS;
  if ((!options.force && bundle.expiresAt > now + REFRESH_MARGIN_MS) || alreadyRotated) {
    return { ok: true, accessToken: bundle.accessToken, expiresAt: bundle.expiresAt };
  }
  if (!bundle.refreshToken) {
    const message = "Plaud session expired without a refresh token. Reconnect your Plaud account.";
    await markNeedsReconnect(env, row, message, now);
    return { ok: false, code: "needs_reconnect", message };
  }

  let clientSecret: string | null = null;
  if (row.oauth_origin) {
    const clientRow = await env.DB.prepare(
      "SELECT client_secret_ciphertext, client_secret_iv, client_secret_key_id FROM plaud_oauth_clients WHERE origin = ?",
    )
      .bind(row.oauth_origin)
      .first<{
        client_secret_ciphertext: string | null;
        client_secret_iv: string | null;
        client_secret_key_id: string | null;
      }>();
    if (clientRow?.client_secret_ciphertext && clientRow.client_secret_iv && clientRow.client_secret_key_id) {
      clientSecret = await open(
        await keyring(env),
        { user_id: "oauth", id: row.oauth_origin, provider: "plaud" },
        "oauth_client_secret",
        {
          ciphertext: clientRow.client_secret_ciphertext,
          iv: clientRow.client_secret_iv,
          keyId: clientRow.client_secret_key_id,
        },
      );
    }
  }

  const http = options.deps?.http ?? fetch;
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: bundle.refreshToken,
    client_id: bundle.clientId,
    resource: options.deps?.mcpEndpoint ?? PLAUD_MCP,
  });
  if (clientSecret) form.set("client_secret", clientSecret);

  const refreshed = await callTokenEndpoint(http, bundle.tokenEndpoint, form, now);
  if (!refreshed.ok) {
    if (refreshed.error === "invalid_client" && row.oauth_origin) {
      await invalidatePlaudClient(env, row.oauth_origin);
      const message = "Plaud OAuth registration expired. Reconnect your Plaud account.";
      await markNeedsReconnect(env, row, message, now);
      return { ok: false, code: "needs_reconnect", message };
    }
    if (refreshed.error === "invalid_grant" || refreshed.status === 400 || refreshed.status === 401) {
      const message = refreshed.description || "Plaud refresh token was revoked or expired. Reconnect Plaud.";
      await markNeedsReconnect(env, row, message, now);
      return { ok: false, code: "needs_reconnect", message };
    }
    return {
      ok: false,
      code: "unavailable",
      message: refreshed.description || `Plaud token refresh failed (${refreshed.status}).`,
    };
  }

  const updatedBundle: PlaudOAuthTokenBundle = {
    ...bundle,
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken ?? bundle.refreshToken,
    tokenType: refreshed.tokenType,
    scope: refreshed.scope ?? bundle.scope,
    expiresAt: refreshed.expiresAt,
  };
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
      connectionId,
      userId,
      row.credentials_iv,
    )
    .run();

  return { ok: true, accessToken: updatedBundle.accessToken, expiresAt: updatedBundle.expiresAt };
}

export async function getFreshPlaudAccessToken(
  env: Env,
  connectionId: string,
  userId: string,
  options: { force?: boolean; failedAccessToken?: string; deps?: PlaudOAuthDeps } = {},
): Promise<string> {
  const now = (options.deps?.now ?? Date.now)();
  if (!options.force) {
    const loaded = await readOAuthBundle(env, connectionId, userId);
    if (!loaded) {
      throw new RecorderError(404, "connection_not_found", "Plaud OAuth connection not found.");
    }
    if (loaded.bundle.expiresAt > now + REFRESH_MARGIN_MS) {
      return loaded.bundle.accessToken;
    }
  }

  const result = options.deps?.http
    ? await refreshPlaudTokenDirect(env, connectionId, userId, options)
    : await env.PLAUD_LOCK.getByName(connectionId).refresh(
        connectionId,
        userId,
        !!options.force,
        options.failedAccessToken,
      );

  if (!result.ok) {
    if (result.code === "needs_reconnect") throw new PlaudReconnectRequiredError(result.message);
    if (result.code === "not_found") {
      throw new RecorderError(404, "connection_not_found", result.message);
    }
    throw new RecorderError(503, "oauth_refresh_unavailable", result.message);
  }
  return result.accessToken;
}
