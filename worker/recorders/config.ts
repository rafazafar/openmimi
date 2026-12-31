import { descriptor, manifests } from "../../shared/recorders/catalog";
import type { EssentialTools } from "../../shared/recorders/providers/essential/adapter";
import { https } from "../../shared/recorders/http";
import { check, field, list, object } from "../../shared/recorders/normalize";
import type { Provider } from "../../shared/recorders/types";
import { usesAccess, type User } from "../auth";
import { bad } from "../http";

export type Source = {
  ingestRevision?: number;
  bridgeHash?: string;
  webhook?: { id: string; revision: number; previousAt?: number };
  id: string;
  provider: Provider;
  userId: string;
  paths: string[];
  uid?: string;
  organization?: string;
  folderId?: string;
  /** The unchanged source default during a per-recording import. */
  configuredFolderId?: string | null;
  model?: string;
  firmware?: string;
  local: boolean;
  audioHosts: string[];
  endpoint?: string;
  tools?: EssentialTools;
  secrets: Record<string, string>;
};
export function forProject(source: Source, folderId: string | null): Source {
  return { ...source, configuredFolderId: source.folderId ?? null, folderId: folderId ?? undefined };
}
export function sources(env: Env): Source[] {
  try {
    const profiles = list(JSON.parse(env.RECORDER_SOURCES || "[]"));
    const credentials = object(JSON.parse(env.RECORDER_CREDENTIALS || "{}"));
    const ids = new Set<string>(),
      keys = new Set<string>();
    const result: Source[] = [];
    for (const v of profiles.map(object)) {
      const id = field(v.id, 64),
        userId = field(v.userId);
      check(v.disabled == null || typeof v.disabled === "boolean");
      check(/^[a-zA-Z0-9_-]+$/.test(id) && !ids.has(id));
      ids.add(id);
      if (v.disabled === true || usesAccess(env) === (userId === "everyone")) continue;
      const secrets = Object.fromEntries(
        Object.entries(object(Object.hasOwn(credentials, id) ? credentials[id] : {})).map(([k, s]) => [
          k,
          field(s, 16384),
        ]),
      );
      const paths = list(v.paths).map((x) => descriptor(field(x))),
        provider = paths[0]?.provider;
      check(provider && paths.every((p) => p.provider === provider));
      const endpoint = v.endpoint ? https(field(v.endpoint, 2048)) : undefined;
      const tools = v.tools ? (object(v.tools) as EssentialTools) : undefined;
      const audioHosts = list(v.audioHosts ?? []).map((v) => field(v));
      const uid = v.uid == null ? undefined : field(v.uid);
      const enabled = paths
        .filter((p) => {
          if (
            p.state === "stub" ||
            (p.unofficial && v.unofficial !== true) ||
            (p.experimental && v.experimental !== true)
          )
            return false;
          const manifest = manifests[provider];
          if (p.runtime === "both" && v.local === true) return true;
          if (p.runtime === "local") return true;
          if (!p.capabilities.webhooks) {
            return (
              !!(manifest.credential && secrets[manifest.credential]) &&
              (!manifest.endpoint || !!endpoint) &&
              (!manifest.toolMapping || !!(tools?.list && tools.detail))
            );
          }
          switch (p.id) {
            case "omi-push":
            case "pocket-push": {
              const key = secrets[manifests[provider].webhookSecret!];
              if (!key || !uid) return false;
              check(!keys.has(key));
              keys.add(key);
              const old = secrets.PREVIOUS_WEBHOOK_SECRET;
              if (old) {
                check(!keys.has(old) && Number.isSafeInteger(Number(secrets.ROTATED_AT)));
                keys.add(old);
              }
              return true;
            }
            default:
              return false;
          }
        })
        .map((p) => p.id);
      const model = v.model == null ? undefined : field(v.model, 40);
      const firmware = v.firmware == null ? undefined : field(v.firmware, 40);
      result.push({
        id,
        userId,
        provider,
        model,
        firmware,
        local: v.local === true,
        paths: enabled,
        secrets,
        endpoint,
        tools,
        uid,
        audioHosts,
        folderId: v.folderId == null ? undefined : field(v.folderId),
        organization: v.organization == null ? undefined : field(v.organization),
      });
    }
    return result;
  } catch {
    throw bad("Invalid recorder configuration.", 503);
  }
}
export function envSource(env: Env, id: string, userId?: string) {
  const s = sources(env).find((p) => p.id === id && (userId === undefined || p.userId === userId));
  if (!s) throw bad("Recorder source unavailable.", 404);
  return s;
}
export async function principal(env: Env, s: Source): Promise<User> {
  if (usesAccess(env) === (s.userId === "everyone")) throw bad("Unknown recorder owner.", 403);
  const u = await env.DB.prepare("SELECT id, name, email, picture, settings FROM users WHERE id = ?")
    .bind(s.userId)
    .first<Pick<User, "id" | "name" | "email" | "picture"> & { settings: string }>();
  if (!u) throw bad("Unknown recorder owner.", 403);
  return { ...u, personal: usesAccess(env), settings: JSON.parse(u.settings), admin: false };
}
