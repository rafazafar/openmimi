import { bounded, decode, https } from "../../../shared/recorders/http";
import { object } from "../../../shared/recorders/normalize";
import type { HttpTransport } from "../../../shared/recorders/ports";
import { PLAUD_MCP } from "../../../shared/recorders/providers/plaud/adapter";
import { RecorderError } from "../body";
import type { PlaudOAuthDeps, PlaudOAuthMetadata } from "./types";

function parseResourceMetadataUrl(header: string | null): string | null {
  if (!header) return null;
  const match = /resource_metadata="([^"]+)"/i.exec(header);
  if (!match?.[1]) return null;
  return https(match[1]);
}

async function metadataResponse(http: HttpTransport, url: string) {
  return http(https(url), {
    method: "GET",
    headers: { Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
}

async function responseObject(response: Response) {
  return object(JSON.parse(decode(await bounded(response.body, 262144))));
}

async function firstMetadata(http: HttpTransport, candidates: string[]) {
  for (const url of new Set(candidates)) {
    const res = await metadataResponse(http, url);
    if (res.ok) return responseObject(res);
    await res.body?.cancel().catch(() => undefined);
  }
  return null;
}

export async function discoverPlaudOAuth(deps: PlaudOAuthDeps = {}): Promise<PlaudOAuthMetadata> {
  const http = deps.http ?? fetch;
  const mcpUrl = new URL(https(deps.mcpEndpoint ?? PLAUD_MCP));
  const pathSuffix = mcpUrl.pathname === "/" ? "" : mcpUrl.pathname.replace(/\/$/, "");
  const candidates = [
    `${mcpUrl.origin}/.well-known/oauth-protected-resource${pathSuffix}`,
    ...(pathSuffix ? [`${mcpUrl.origin}/.well-known/oauth-protected-resource`] : []),
  ];

  let protectedMeta = await firstMetadata(http, candidates);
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
    const res = await metadataResponse(http, metadataUrl);
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new RecorderError(
        502,
        "oauth_discovery_failed",
        `Plaud OAuth metadata request failed (${res.status}).`,
      );
    }
    protectedMeta = await responseObject(res);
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

  const asMeta = await firstMetadata(http, asCandidates);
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

export async function callTokenEndpoint(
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

export async function registerClient(http: HttpTransport, metadata: PlaudOAuthMetadata, redirectUri: string) {
  if (!metadata.registrationEndpoint) {
    throw new RecorderError(
      502,
      "oauth_registration_failed",
      "Plaud OAuth server does not advertise dynamic client registration.",
    );
  }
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
  const regBody = await responseObject(regRes);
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
  return { clientId, clientSecret, authMethod };
}
