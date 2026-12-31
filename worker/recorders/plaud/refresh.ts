import { PLAUD_MCP } from "../../../shared/recorders/providers/plaud/adapter";
import { RecorderError } from "../body";
import { keyring } from "../crypto";
import {
  type RefreshResult,
  type PlaudOAuthTokenBundle,
  PlaudReconnectRequiredError,
  type PlaudOAuthDeps,
} from "./types";
import { readOAuthBundle, markNeedsReconnect, saveTokens } from "./tokens";
import { cachedClient, clientSecretFor, invalidatePlaudClient } from "./client";
import { callTokenEndpoint } from "./provider";

export const REFRESH_MARGIN_MS = 5 * 60 * 1000;

type RefreshOptions = { force?: boolean; failedAccessToken?: string; deps?: PlaudOAuthDeps };

export async function refreshPlaudTokenDirect(
  env: Env,
  connectionId: string,
  userId: string,
  options: RefreshOptions = {},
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

  const client = row.oauth_origin ? await cachedClient(env, row.oauth_origin) : null;
  const clientSecret = client ? await clientSecretFor(await keyring(env), client) : null;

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
  await saveTokens(env, row, updatedBundle, now);
  return { ok: true, accessToken: updatedBundle.accessToken, expiresAt: updatedBundle.expiresAt };
}

export async function getFreshPlaudAccessToken(
  env: Env,
  connectionId: string,
  userId: string,
  options: RefreshOptions = {},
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
