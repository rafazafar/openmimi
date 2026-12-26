import { Hono } from "hono";
import { languageFeatures, type LanguageFeature, type Connection } from "../shared/aiSettings";
import { adminOnly, firstAdminSet, bad, json, text, type App } from "./http";
import {
  commitConfig,
  configured,
  conflict,
  describe,
  endpoint,
  loadConfig,
  readRoutes,
  routeFor,
  seal,
  type Store,
} from "./aiConfig";
import { encryptionKeys } from "./encryption";
import { structured, streamed, object } from "./ai";

const path = "/ai-settings";
export const aiSettings = new Hono<App>();
aiSettings.use(path, adminOnly, firstAdminSet, async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});
async function view(env: Env, data: Store) {
  const result = describe(env, data);
  result.encryptedStorage = Boolean(await encryptionKeys(env).catch(() => null));
  return result;
}
aiSettings.get(path, async (c) => c.json(await view(c.env, await loadConfig(c.env))));
aiSettings.post(path, async (c) => {
  const env = c.env,
    body = await json(c),
    store = await loadConfig(env);
  if (body.rev !== store.rev) throw conflict();
  const settings = describe(env, store);
  switch (body.op) {
    case "connection": {
      const existing = store.connections.find((x) => x.id === body.id);
      if (body.id !== undefined && !existing) throw bad("This connection cannot be edited.");
      if (!existing && store.connections.length >= 24)
        throw bad("A workspace can have up to 24 saved connections.");
      const name = text(body.name, "Connection name", 80),
        url = endpoint(body.url),
        protocol = body.protocol;
      if (settings.connections.some((x) => x.id !== body.id && x.name.toLowerCase() === name.toLowerCase()))
        throw bad("Choose a different connection name.");
      if (protocol !== "responses" && protocol !== "chat" && protocol !== "elevenlabs")
        throw bad("Unknown protocol.");
      const connection: Connection = {
        id: existing?.id ?? crypto.randomUUID(),
        name,
        protocol,
        url,
        managed: true,
      };
      let secret = existing?.secret;
      if (body.key !== undefined && body.key !== "") {
        const key = text(body.key, "API key", 4096);
        if (!/^[!-~]+$/.test(key)) throw bad("The API key contains invalid characters.");
        secret = await seal(env, connection, key);
      } else if (!existing || !secret || existing.url !== url || existing.protocol !== protocol)
        throw bad("Enter the API key for this endpoint.");
      const saved = { ...connection, secret };
      if (existing) Object.assign(existing, saved);
      else store.connections.push(saved);
      for (const [feature, route] of Object.entries(store.routes)) {
        if (route.connection === saved.id)
          routeFor(describe(env, store), feature as keyof Store["routes"], route);
      }
      break;
    }
    case "remove": {
      if (!store.connections.some((x) => x.id === body.id)) throw bad("This connection cannot be removed.");
      if (Object.values(store.routes).some((r) => r.connection === body.id))
        throw bad("Reassign the functions that use this connection first.");
      store.connections = store.connections.filter((x) => x.id !== body.id);
      break;
    }
    case "routes":
      store.routes = readRoutes(settings, body.routes);
      break;
    case "test": {
      const feature = body.feature as LanguageFeature;
      if (!languageFeatures.includes(feature)) throw bad("Choose a language function.");
      const route = routeFor(settings, feature, body.route);
      const runtime = await configured(env, feature, store, route);
      const purpose = { kind: feature, user: null };
      const start = Date.now();
      try {
        if (feature === "ask") {
          const answer = await streamed(
            runtime,
            purpose,
            { instructions: "Reply with OK.", input: [{ role: "user", content: "Connection test" }] },
            async () => {},
          );
          if (!answer.trim()) throw Error();
        } else {
          const answer = await structured<{ ok: boolean }>(runtime, purpose, {
            name: "connection_test",
            instructions: 'Return only the JSON object {"ok":true}.',
            input: "Connection test",
            schema: object({ ok: { type: "boolean" } }),
          });
          if (answer?.ok !== true) throw Error();
        }
      } catch {
        throw bad("The model test failed. Check the endpoint, key, model and reasoning effort.", 502);
      }
      return c.json({ ms: Date.now() - start });
    }
    default:
      throw bad("Unknown AI setting.");
  }
  await commitConfig(env, store);
  store.rev++;
  return c.json(await view(env, store));
});
