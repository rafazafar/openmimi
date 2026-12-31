import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AISettings, Routes } from "../shared/aiSettings";
import { configured } from "../worker/aiConfig";
import { structured, streamed } from "../worker/ai";
import { liveAddress, transcribe } from "../worker/providers";
import { access, person, serveKeys } from "./people";
const adminMail = "ai-admin@example.org";
const server = {
  ...access,
  ADMIN_EMAIL: adminMail,
  KNOWLEDGE_BASE_URL: "https://router.example.org/v1",
  KNOWLEDGE_API_KEY: "secret-server",
};
const me = person(adminMail, server),
  path = "/ai-settings";
beforeEach(async () => {
  serveKeys();
  await env.DB.prepare("UPDATE ai_settings SET rev=0, config=? WHERE id=1")
    .bind(JSON.stringify({ connections: [], routes: {} }))
    .run();
});
afterEach(() => vi.unstubAllGlobals());
async function get() {
  const r = await me(path);
  expect(r.status).toBe(200);
  expect(r.headers.get("cache-control")).toContain("no-store");
  const raw = await r.text();
  for (const key of ["secret-server", "secret-client", "el-test", "oa-test", "ciphertext"])
    expect(raw).not.toContain(key);
  return JSON.parse(raw) as AISettings;
}
async function send(body: object, rev: number, status = 200) {
  const r = await me(path, "POST", { ...body, rev });
  const raw = await r.text();
  expect(r.status, raw).toBe(status);
  for (const key of ["secret-server", "secret-client", "ciphertext"]) expect(raw).not.toContain(key);
  return JSON.parse(raw);
}
const create = {
  op: "connection",
  protocol: "chat",
  url: "https://chat.example.org/v1/",
  name: "Gateway",
  key: "secret-client",
};
const prompt = { instructions: "Reply with JSON", input: "Hi", schema: { type: "object" }, name: "example" };
test("only workspace admins can inspect or configure providers", async () => {
  const member = person("ai-member@example.org", server);
  expect((await member(path)).status).toBe(403);
  expect((await member(path, "POST", { ...create, rev: 0 })).status).toBe(403);
  expect((await person(adminMail, { ...server, ADMIN_EMAIL: "" })(path)).status).toBe(503);
  const settings = await get();
  expect(settings.defaults.knowledge).toEqual({
    connection: "knowledge",
    model: "cx/gpt-6.2-sol",
    effort: "medium",
  });
  expect(settings.defaults.minutes?.model).toBe("house-model");
  expect(settings.defaults.live?.model).toBe("scribe_v3_live");
  const noRing = person(adminMail, { ...server, ENCRYPTION_KEY: undefined });
  expect(await (await noRing(path)).json()).toMatchObject({ encryptedStorage: false });
  expect((await noRing(path, "POST", { ...create, rev: 0 })).status).toBe(503);
});
test("rotate, bind and remove encrypted keys without moving a saved key to a new endpoint", async () => {
  for (const url of [
    "http://test.example.org",
    "https://127.0.0.1",
    "https://[::1]",
    "https://me:key@example.org",
    "https://example.org/?key=secret-client",
    "https://example.org/#id",
    "https://localhost",
  ])
    await send({ ...create, url }, 0, 400);
  await send(create, 0);
  const saved = await get(),
    connection = saved.connections.find((c) => c.managed)!;
  expect(connection).toMatchObject({ url: "https://chat.example.org/v1", name: "Gateway" });
  const id = connection.id;
  const stored = await env.DB.prepare("SELECT config FROM ai_settings").first<string>("config");
  expect(stored).not.toContain("secret-client");
  expect(stored).toContain("ciphertext");
  await send({ op: "remove", id }, 0, 409);
  await send({ ...create, id, url: "https://other.example.org", key: "" }, 1, 400);
  await send({ ...create, id, protocol: "responses", key: "" }, 1, 400);
  await send({ ...create, id: "openai" }, 1, 400);
  await send({ ...create, id, key: undefined, name: "New name" }, 1);
  const route = { connection: id, model: "cx/gpt-6.2-sol", effort: "medium" };
  await send({ op: "routes", routes: { live: route } }, 2, 400);
  await send({ op: "routes", routes: { unknown: route } }, 2, 400);
  await send({ op: "routes", routes: { ask: { ...route, model: "" } } }, 2, 400);
  await send(
    { op: "routes", routes: { default: route, knowledge: { connection: "openai", model: "independent" } } },
    2,
  );
  expect((await configured(server, "minutes")).OPENAI_API_KEY).toBe("secret-client");
  expect((await configured(server, "knowledge")).OPENAI_API_KEY).toBe(server.OPENAI_API_KEY);
  expect(JSON.stringify(await (await me("/session")).json())).not.toContain("secret-client");
  await expect(configured({ ...server, ENCRYPTION_KEY: undefined }, "minutes")).rejects.toThrow(
    "Cannot open",
  );
  await send({ op: "remove", id }, 3, 400);
  await send({ ...create, id, key: "rotated" }, 3);
  expect((await configured(server, "translate")).OPENAI_API_KEY).toBe("rotated");
  await send({ op: "routes", routes: {} }, 4);
  expect((await configured(server, "knowledge")).OPENAI_API_KEY).toBe("secret-server");
  await send({ op: "remove", id }, 5);
  expect((await get()).connections.some((c) => c.managed)).toBe(false);
});
test("per-function routing reaches JSON, streaming and speech adapters and test requests use no records", async () => {
  await send(create, 0);
  const id = (await get()).connections.find((c) => c.managed)!.id;
  await send({ ...create, name: "Speech", protocol: "elevenlabs", url: "https://speech.example.org" }, 1);
  const voice = (await get()).connections.find((c) => c.name === "Speech")!.id;
  const routes: Routes = {
    minutes: { connection: id, model: "minutes-id", effort: "medium" },
    insights: { connection: "openai", model: "insights-id", effort: "high" },
    translate: { connection: id, model: "translate-id" },
    ask: { connection: id, model: "ask-id", effort: "low" },
    speech: { connection: voice, model: "recorded-id" },
    live: { connection: "elevenlabs", model: "live-id" },
  };
  await send({ op: "routes", routes }, 2);
  expect(await (await me("/session")).json()).toMatchObject({
    model: "ask-id",
    speech: "elevenlabs",
    speechModel: "recorded-id",
    liveSpeech: true,
  });
  const previous = fetch,
    calls: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  let fail = false;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (
      !String(url).startsWith("https://chat.example.org") &&
      !String(url).startsWith("https://router.test") &&
      !String(url).startsWith("https://speech.example.org") &&
      !String(url).startsWith("https://api.elevenlabs.io")
    )
      return previous(url, init);
    expect(init?.redirect).toBe("manual");
    if (fail) return new Response("secret-client", { status: 403 });
    const headers = new Headers(init?.headers);
    if (String(url).endsWith("realtime_scribe")) {
      expect(headers.get("xi-api-key")).toBe("el-test");
      return Response.json({ token: "single-use" });
    }
    if (String(url).endsWith("/speech-to-text")) {
      expect(headers.get("xi-api-key")).toBe("secret-client");
      expect(await new Response(init?.body).text()).toContain("recorded-id");
      return Response.json({ words: [] });
    }
    const body = JSON.parse(String(init?.body));
    calls.push({ url, auth: headers.get("authorization"), body });
    if (url.endsWith("/responses"))
      return Response.json({
        status: "completed",
        output: [{ content: [{ type: "output_text", text: '{"ok":true}' }] }],
      });
    if (body.stream)
      return new Response(
        'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"ok":true}' } }] });
  });
  for (const kind of ["minutes", "translate", "insights"] as const) {
    expect(await structured(await configured(server, kind), { kind, user: null }, prompt)).toEqual({
      ok: true,
    });
  }
  expect(calls[0]).toMatchObject({
    auth: "Bearer secret-client",
    url: "https://chat.example.org/v1/chat/completions",
    body: { model: "minutes-id", reasoning_effort: "medium" },
  });
  expect(calls[1]?.body.model).toBe("translate-id");
  expect(calls[2]).toMatchObject({
    url: "https://router.test/v1/responses",
    body: { model: "insights-id", reasoning: { effort: "high" } },
  });
  const ask = await configured(server, "ask");
  expect(
    await streamed(
      ask,
      { kind: "ask", user: null },
      { instructions: "Hello", input: [{ role: "user", content: "test" }] },
      async () => {},
    ),
  ).toBe("OK");
  expect(calls[3]?.body).toMatchObject({ model: "ask-id", reasoning_effort: "low", stream: true });
  expect(await liveAddress(await configured(server, "live"), "en")).toContain("model_id=live-id");
  await transcribe(await configured(server, "speech"), "https://example.com/audio", "a.mp3", "en");
  const testCall = { op: "test", feature: "minutes", route: routes.minutes };
  expect(await send(testCall, 3)).toHaveProperty("ms");
  expect(JSON.stringify(calls.at(-1)?.body)).toContain("Connection test");
  fail = true;
  await send(testCall, 3, 502);
  expect((await get()).rev).toBe(3);
});
test("a workspace can start without server providers and enable only Ask AI", async () => {
  const minimal = {
    ...server,
    AI: undefined,
    OPENAI_API_KEY: undefined,
    KNOWLEDGE_API_KEY: undefined,
    KNOWLEDGE_BASE_URL: undefined,
    ELEVENLABS_API_KEY: undefined,
  } as unknown as Env;
  const admin = person(adminMail, minimal);
  expect(await (await admin("/session")).json()).toMatchObject({
    missing: [],
    summaries: false,
    liveSpeech: false,
  });
  expect((await admin(path, "POST", { ...create, rev: 0 })).status).toBe(200);
  const id = (await get()).connections.find((c) => c.managed)!.id;
  expect(
    (
      await admin(path, "POST", {
        op: "routes",
        rev: 1,
        routes: { ask: { connection: id, model: "cx/ask-model" } },
      })
    ).status,
  ).toBe(200);
  expect(await (await admin("/session")).json()).toMatchObject({
    model: "ask-model",
    summaries: false,
    aiFeatures: { minutes: false, ask: true, knowledge: false, translate: false, insights: false },
  });
  expect((await configured(minimal, "ask")).OPENAI_API_KEY).toBe("secret-client");
  await expect(configured(minimal, "minutes")).rejects.toThrow("Set up this function");
  await expect(configured(minimal, "speech")).rejects.toThrow("Set up transcription");
});
test("Workers AI overrides take precedence over server keys and can be reset", async () => {
  const bound = { ...server, AI: {} as Env["AI"] };
  const admin = person(adminMail, bound);
  const routes = {
    default: { connection: "workers", model: "@cf/openai/gpt-oss-120b", effort: "high" },
    speech: { connection: "workers", model: "@cf/deepgram/nova-3" },
  };
  expect((await admin(path, "POST", { op: "routes", rev: 0, routes })).status).toBe(200);
  const runtime = await configured(bound, "knowledge");
  expect(runtime.aiProtocol).toBe("workers");
  expect(runtime.aiEffort).toBe("high");
  expect(runtime.OPENAI_API_KEY).toBeUndefined();
  expect((await configured(bound, "speech")).ELEVENLABS_API_KEY).toBeUndefined();
  expect(await (await admin("/session")).json()).toMatchObject({ speech: "cloudflare", liveSpeech: false });
  const mixed = { ...routes, live: { connection: "elevenlabs", model: "scribe_v3_live" } };
  expect((await admin(path, "POST", { op: "routes", rev: 1, routes: mixed })).status).toBe(200);
  expect(await (await admin("/session")).json()).toMatchObject({ speech: "cloudflare", liveSpeech: true });
  expect((await admin(path, "POST", { op: "routes", rev: 2, routes: {} })).status).toBe(200);
  expect((await configured(bound, "knowledge")).aiProtocol).toBe("chat");
  expect(await (await admin("/session")).json()).toMatchObject({ speech: "elevenlabs", liveSpeech: true });
});

test("a missing server connection can be replaced one function at a time", async () => {
  const old = { connection: "openai", model: "old" };
  await send({ op: "routes", routes: { minutes: old, ask: old } }, 0);
  const changed = { ...server, OPENAI_API_KEY: undefined };
  const admin = person(adminMail, changed);
  const replacement = { connection: "knowledge", model: "new" };
  const r = await admin(path, "POST", { op: "routes", rev: 1, routes: { minutes: replacement, ask: old } });
  expect(r.status).toBe(200);
  expect((await configured(changed, "minutes")).SUMMARY_MODEL).toBe("new");
  await expect(configured(changed, "ask")).rejects.toThrow("unavailable");
  const invalid = await admin(path, "POST", {
    op: "routes",
    rev: 2,
    routes: { minutes: replacement, ask: { ...old, model: "changed" } },
  });
  expect(invalid.status).toBe(400);
});
