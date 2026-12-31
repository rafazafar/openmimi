import { https } from "../../shared/recorders/http";
import { PLAUD_MCP } from "../../shared/recorders/providers/plaud/adapter";
import { createPlaudMcpClient } from "../../shared/recorders/providers/plaud/client";
import type { User } from "../auth";
import { bad } from "../http";
import { RecorderError } from "./body";
import { keyring, proof, seal, tokenHash } from "./crypto";
import type { PlaudOAuthDeps, PlaudOAuthTokenBundle } from "./plaud/types";
import { connectionConfig, saveConnection } from "./plaud/connections";
import { discoverPlaudOAuth, callTokenEndpoint } from "./plaud/provider";
import { getOrRegisterPlaudClient, invalidatePlaudClient } from "./plaud/client";
import { saveState, consumeState } from "./plaud/state";

const encoder = new TextEncoder();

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

export async function startPlaudOAuth(
  env: Env,
  user: User,
  requestOrigin: string,
  input: unknown,
  deps: PlaudOAuthDeps = {},
): Promise<{ authorizeUrl: string; redirectUri: string }> {
  const now = (deps.now ?? Date.now)();
  const origin = resolveOAuthOrigin(env, requestOrigin);
  const config = await connectionConfig(env, user, input);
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

  await saveState(env, user.id, origin, stateHash, sealedVerifier, config, now);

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
  const { config, verifier, ring } = await consumeState(env, user.id, origin, stateHash, now);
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

  return saveConnection(env, user, config, bundle, ring, { accountId, accountLabel, origin, now });
}
export {
  type PlaudOAuthTokenBundle,
  type PlaudOAuthMetadata,
  type PlaudDcrClient,
  type PlaudOAuthStateConfig,
  type PlaudOAuthDeps,
  type RefreshResult,
  PlaudReconnectRequiredError,
  isPlaudOAuthBundle,
} from "./plaud/types";

export { discoverPlaudOAuth } from "./plaud/provider";

export { callbackUri, invalidatePlaudClient, getOrRegisterPlaudClient } from "./plaud/client";

export { parsePlaudSyncOptions } from "./plaud/connections";

export { markNeedsReconnect } from "./plaud/tokens";

export { REFRESH_MARGIN_MS, refreshPlaudTokenDirect, getFreshPlaudAccessToken } from "./plaud/refresh";
