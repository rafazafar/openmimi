import {
  compatible,
  cleanUrl,
  effortPattern,
  modelPattern,
  NOVA,
  effectiveRoute,
  features,
  languageFeatures,
  type AISettings,
  type Connection,
  type Feature,
  type Routes,
  type Route,
} from "../shared/aiSettings";
import { encryptionKeys } from "./encryption";
import { bad, text } from "./http";

type Secret = { kid: string; iv: string; ciphertext: string };
type StoredConnection = Connection & { secret: Secret };
export type Store = { rev: number; connections: StoredConnection[]; routes: Routes };
export type Runtime = Env & {
  aiProtocol?: "responses" | "chat" | "workers";
  aiEffort?: string;
  speechModel?: string;
  managedAI?: boolean;
};
const encode = new TextEncoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const bytes = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const aad = ({ id, url, protocol }: Connection) => encode.encode(JSON.stringify([id, protocol, url]));
export async function seal(env: Env, connection: Connection, key: string): Promise<Secret> {
  const ring = await encryptionKeys(env).catch(() => null);
  if (!ring) throw bad("Set ENCRYPTION_KEY on the server before storing API keys.", 503);
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    kid = ring.active;
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad(connection) },
    await ring.derive(kid, "ai", "api-key"),
    encode.encode(key),
  );
  return { kid, iv: b64(iv), ciphertext: b64(new Uint8Array(ciphertext)) };
}
async function unseal(env: Env, connection: StoredConnection) {
  try {
    const { kid, iv, ciphertext } = connection.secret;
    const ring = await encryptionKeys(env);
    const raw = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes(iv), additionalData: aad(connection) },
      await ring.derive(kid, "ai", "api-key"),
      bytes(ciphertext),
    );
    return new TextDecoder().decode(raw);
  } catch {
    throw bad("Cannot open the saved API key. Check the server encryption key or replace the API key.", 503);
  }
}
export async function loadConfig(env: Env): Promise<Store> {
  const row = await env.DB.prepare("SELECT rev,config FROM ai_settings WHERE id=1").first<{
    rev: number;
    config: string;
  }>();
  if (!row) throw bad("AI settings are unavailable.", 503);
  return { ...JSON.parse(row.config), rev: row.rev };
}
export async function commitConfig(env: Env, { rev, routes, connections }: Store) {
  const saved = await env.DB.prepare("UPDATE ai_settings SET rev=rev+1,config=? WHERE id=1 AND rev=?")
    .bind(JSON.stringify({ routes, connections }), rev)
    .run();
  if (!saved.meta.changes) throw conflict();
}
export const conflict = () => bad("AI settings changed. Reload the page and try again.", 409);

export const sol = "cx/gpt-6.2-sol";
const publicAddress = (value: string) => {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return "";
    return url.href.replace(/\/+$/, "");
  } catch {
    return "";
  }
};
export function endpoint(value: unknown) {
  const input = text(value, "Base URL", 1024);
  const url = cleanUrl(input);
  if (!url) throw bad("Use the public HTTPS hostname of your AI provider.");
  return url;
}
export function describe(env: Env, store: Store): AISettings {
  const defaults: AISettings["defaults"] = {};
  const connections: Connection[] = [];
  const add = (id: string, name: string, protocol: Connection["protocol"], url = "") =>
    connections.push({ id, name, protocol, url: publicAddress(url), managed: false });
  if (env.AI) add("workers", "Workers AI", "workers");
  if (env.OPENAI_API_KEY)
    add("openai", "OpenAI", "responses", env.OPENAI_BASE_URL || "https://api.openai.com/v1");
  if (env.KNOWLEDGE_BASE_URL && env.KNOWLEDGE_API_KEY)
    add("knowledge", "Chat Completions", "chat", env.KNOWLEDGE_BASE_URL);
  if (env.ELEVENLABS_API_KEY) add("elevenlabs", "ElevenLabs", "elevenlabs", env.ELEVENLABS_BASE_URL);
  for (const f of languageFeatures) {
    const name = (f === "knowledge" && env.KNOWLEDGE_MODEL) || env.SUMMARY_MODEL;
    if (f === "knowledge" && (env.KNOWLEDGE_BASE_URL || env.KNOWLEDGE_API_KEY)) {
      if (env.KNOWLEDGE_BASE_URL && env.KNOWLEDGE_API_KEY)
        defaults[f] = { connection: "knowledge", model: env.KNOWLEDGE_MODEL || sol };
    } else if (env.OPENAI_API_KEY) defaults[f] = { connection: "openai", model: name || "gpt-6.2-sol" };
    else if (env.AI)
      defaults[f] = {
        connection: "workers",
        model: name?.startsWith("@cf/") ? name : "@cf/openai/gpt-oss-120b",
        effort: "medium",
      };
  }
  const knowledge = defaults.knowledge;
  if (knowledge)
    knowledge.effort =
      env.KNOWLEDGE_EFFORT || ([sol, "gpt-6.2-sol"].includes(knowledge.model) ? "medium" : knowledge.effort);
  if (env.ELEVENLABS_API_KEY) {
    defaults.speech = { connection: "elevenlabs", model: "scribe_v3" };
    defaults.live = { connection: "elevenlabs", model: "scribe_v3_live" };
  } else if (env.AI) defaults.speech = { connection: "workers", model: NOVA };
  for (const { id, name, protocol, url } of store.connections)
    connections.push({ id, name, protocol, url, managed: true });
  return {
    rev: store.rev,
    routes: store.routes,
    defaults,
    connections,
    encryptedStorage: Boolean(env.ENCRYPTION_KEY),
  };
}

export function routeFor(settings: AISettings, feature: Feature | "default", value: unknown): Route {
  const input = value as Route;
  const connection = settings.connections.find((c) => c.id === input?.connection);
  if (!connection) throw bad("Choose an available connection.");
  const { protocol, id } = connection;
  const speech = feature === "speech" || feature === "live";
  if (!compatible(connection, feature)) throw bad("Choose a compatible connection.");
  const model = text(input.model, "Model", 200);
  if (!modelPattern.test(model)) throw bad("Invalid model ID.");
  if (protocol === "workers" && (speech ? model !== NOVA : !model.startsWith("@cf/")))
    throw bad("Choose a Workers AI model.");
  const effort = input.effort || undefined;
  if (effort && (speech || typeof effort !== "string" || !effortPattern.test(effort)))
    throw bad("Invalid reasoning effort.");
  return { connection: id, model, ...(effort ? { effort } : {}) };
}
export function readRoutes(settings: AISettings, raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("Invalid function settings.");
  const routes: Routes = {};
  for (const [name, value] of Object.entries(raw)) {
    const feature = name as keyof Routes;
    if (feature !== "default" && !features.includes(feature)) throw bad("Unknown AI function.");
    // An operator may have removed a server connection. Allow an admin to repair one row
    // without sending other affected functions to a different provider.
    const old = settings.routes[feature];
    const input = value as Route | null;
    routes[feature] =
      old && old.connection === input?.connection && old.model === input.model && old.effort === input.effort
        ? old
        : routeFor(settings, feature, value);
  }
  return routes;
}

/** Resolve one operation into a private copy. Never put this value in a Workflow step result. */
export async function configured(env: Env, feature: Feature, store?: Store, test?: Route): Promise<Runtime> {
  const data = store ?? (await loadConfig(env)),
    settings = describe(env, data);
  const route = test ?? effectiveRoute(settings, feature);
  if (!route) {
    if (feature === "knowledge" && (env.KNOWLEDGE_BASE_URL || env.KNOWLEDGE_API_KEY))
      throw bad("Incomplete knowledge configuration.", 503);
    if (feature === "live") return { ...env, ELEVENLABS_API_KEY: undefined };
    if (feature === "speech") throw bad("Set up transcription in AI settings.", 503);
    throw bad("Set up this function in AI settings.", 503);
  }
  const connection = settings.connections.find((c) => c.id === route.connection);
  if (!connection) throw bad("The AI provider is unavailable. Check AI settings.", 503);
  const saved = data.connections.find((c) => c.id === connection.id);
  const key = saved
    ? await unseal(env, saved)
    : connection.id === "knowledge"
      ? env.KNOWLEDGE_API_KEY
      : connection.id === "openai"
        ? env.OPENAI_API_KEY
        : connection.id === "elevenlabs"
          ? env.ELEVENLABS_API_KEY
          : undefined;
  if (feature === "speech" || feature === "live") {
    return {
      ...env,
      ELEVENLABS_API_KEY: key,
      ELEVENLABS_BASE_URL: saved?.url ?? env.ELEVENLABS_BASE_URL,
      speechModel: route.model,
      managedAI: !!saved,
    };
  }
  const protocol = connection.protocol;
  if (protocol === "elevenlabs") throw bad("Invalid language provider.", 503);
  return {
    ...env,
    aiProtocol: protocol,
    aiEffort: route.effort,
    managedAI: !!saved,
    OPENAI_API_KEY: key,
    OPENAI_BASE_URL: saved?.url ?? (protocol === "chat" ? env.KNOWLEDGE_BASE_URL : env.OPENAI_BASE_URL),
    SUMMARY_MODEL: route.model,
  };
}
export async function enabled(env: Env, feature: Feature) {
  const settings = describe(env, await loadConfig(env));
  const route = effectiveRoute(settings, feature);
  return !!route && settings.connections.some((c) => c.id === route.connection);
}
