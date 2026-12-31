import type { PlaudSyncOptions } from "../../../shared/recorders/connections";
import type { HttpTransport } from "../../../shared/recorders/ports";
import { RecorderError } from "../body";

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
