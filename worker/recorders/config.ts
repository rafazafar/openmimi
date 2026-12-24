import { catalog, descriptor } from "../../shared/recorders/catalog";
import { essential, type EssentialTools } from "../../shared/recorders/essential";
import { https } from "../../shared/recorders/http";
import { mcpHttp } from "../../shared/recorders/mcp";
import { check, field, list, object } from "../../shared/recorders/normalize";
import { omi } from "../../shared/recorders/omi";
import { oneMira } from "../../shared/recorders/onemira";
import { plaud, PLAUD_MCP } from "../../shared/recorders/plaud";
import { pocket } from "../../shared/recorders/pocket";
import type { Provider } from "../../shared/recorders/types";
import { usesAccess, type User } from "../auth";
import { bad } from "../http";

export type Source = {
  id: string; provider: Provider; userId: string; paths: string[]; uid?: string; organization?: string; folderId?: string;
  model?: string; firmware?: string; local: boolean; audioHosts: string[]; endpoint?: string; tools?: EssentialTools; secrets: Record<string, string>;
};
export function sources(env: Env): Source[] {
  try {
    const profiles = list(JSON.parse(env.RECORDER_SOURCES || "[]"));
    const credentials = object(JSON.parse(env.RECORDER_CREDENTIALS || "{}"));
    const ids = new Set<string>(), keys = new Set<string>();
    const result: Source[] = [];
    for (const v of profiles.map(object)) {
      const id = field(v.id, 64), userId = field(v.userId);
      check(v.disabled == null || typeof v.disabled === "boolean");
      check(/^[a-zA-Z0-9_-]+$/.test(id) && !ids.has(id));
      ids.add(id);
      if (v.disabled === true || usesAccess(env) === (userId === "everyone")) continue;
      const secrets = Object.fromEntries(Object.entries(object(Object.hasOwn(credentials, id) ? credentials[id] : {})).map(([k, s]) => [k, field(s, 16384)]));
      const paths = list(v.paths).map((x) => descriptor(field(x))), provider = paths[0]?.provider;
      check(provider && paths.every((p) => p.provider === provider));
      const endpoint = v.endpoint ? https(field(v.endpoint, 2048)) : undefined;
      const tools = v.tools ? object(v.tools) as EssentialTools : undefined;
      const audioHosts = list(v.audioHosts ?? []).map((v) => field(v));
      const uid = v.uid == null ? undefined : field(v.uid);
      const enabled = paths.filter((p) => {
        if (p.state === "stub" || (p.unofficial && v.unofficial !== true) || (p.experimental && v.experimental !== true)) return false;
        switch (p.id) {
          case "omi-rest": return secrets.OMI_API_KEY;
          case "pocket-rest": return secrets.POCKET_API_KEY;
          case "plaud-mcp": return secrets.PLAUD_MCP_ACCESS_TOKEN || v.local === true;
          case "essential-mcp": return endpoint && secrets.ESSENTIAL_MCP_TOKEN && tools?.list && tools.detail;
          case "onemira-mcp": return (endpoint && secrets.ONEMIRA_MCP_TOKEN) || v.local === true;
          case "omi-push":
          case "pocket-push": {
            const key = secrets[provider === "omi" ? "OMI_WEBHOOK_SECRET" : "POCKET_WEBHOOK_SECRET"];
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
          default: return true;
        }
      }).map((p) => p.id);
      const model = v.model == null ? undefined : field(v.model, 40);
      const firmware = v.firmware == null ? undefined : field(v.firmware, 40);
      result.push({ id, userId, provider, model, firmware, local: v.local === true, paths: enabled, secrets, endpoint, tools, uid, audioHosts,
        folderId: v.folderId == null ? undefined : field(v.folderId), organization: v.organization == null ? undefined : field(v.organization) });
    }
    return result;
  } catch { throw bad("Invalid recorder configuration.", 503); }
}
function describe(s: Source) {
  const { id, provider, paths, folderId, model, firmware, secrets, endpoint } = s;
  const audio = paths.includes("pocket-rest") && s.audioHosts.length > 0;
  const cloud = paths.some((p) => p.endsWith("-rest") || p === "essential-mcp"
    || (p === "onemira-mcp" && endpoint && secrets.ONEMIRA_MCP_TOKEN)
    || (p === "plaud-mcp" && secrets.PLAUD_MCP_ACCESS_TOKEN));
  return { id, provider, paths, folderId, model, firmware, audio, cloud };
}
export function status(env: Env, user: User) {
  const mine = sources(env).filter((s) => s.userId === user.id);
  return {
    sources: mine.map(describe),
    adapters: catalog.map((d) => {
      const available = mine.some((s) => s.paths.includes(d.id));
      if (available) {
        const audio = d.id === "pocket-rest" ? mine.some((s) => s.paths.includes(d.id) && s.audioHosts.length > 0) : d.capabilities.audio;
        return { ...d, state: "available", capabilities: { ...d.capabilities, audio }, reason: undefined };
      }
      if (d.state === "stub") return d;
      return { ...d, state: "disabled", reason: d.reason ?? "No configured source or missing credentials." };
    }),
  };
}
export function source(env: Env, id: string, userId?: string) {
  const s = sources(env).find((p) => p.id === id && (userId === undefined || p.userId === userId));
  if (!s) throw bad("Recorder source unavailable.", 404);
  return s;
}
export function cloud(s: Source) {
  if (s.paths.includes("pocket-rest")) return pocket(s.secrets.POCKET_API_KEY!);
  if (s.paths.includes("omi-rest")) return omi(s.secrets.OMI_API_KEY!);
  if (s.paths.includes("plaud-mcp") && s.secrets.PLAUD_MCP_ACCESS_TOKEN) return plaud(mcpHttp(PLAUD_MCP, s.secrets.PLAUD_MCP_ACCESS_TOKEN!));
  if (s.paths.includes("essential-mcp")) return essential(mcpHttp(s.endpoint!, s.secrets.ESSENTIAL_MCP_TOKEN!), s.tools!);
  if (s.paths.includes("onemira-mcp") && s.endpoint && s.secrets.ONEMIRA_MCP_TOKEN) return oneMira(mcpHttp(s.endpoint, s.secrets.ONEMIRA_MCP_TOKEN));
  throw bad("Cloud reads unavailable.", 503);
}
export async function principal(env: Env, s: Source): Promise<User> {
  const u = await env.DB.prepare("SELECT id, name, email, picture, settings FROM users WHERE id = ?").bind(s.userId)
    .first<Pick<User, "id" | "name" | "email" | "picture"> & { settings: string }>();
  if (!u) throw bad("Unknown recorder owner.", 403);
  return { ...u, personal: usesAccess(env), settings: JSON.parse(u.settings), admin: false };
}
