import { env, exports } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Catalog, Issued, Rotation, Saved } from "../../shared/recorders/connections";
import { normalizeRecording } from "../../shared/recorders/normalize";
import app from "../../worker/index";
import { principal } from "../../worker/recorders/config";
import { resolveSource } from "../../worker/recorders/connections";
import { reserve } from "../../worker/recorders/import";
import { inGrace } from "../../worker/recorders/crypto";
import { cleanup, runJob } from "../../worker/recorders/sync";
import { access, idOf, person, serveKeys } from "../people";
import { conversation, local, pocketHook, summary } from "./fixtures/cloud";

const root = "/recorders/connections",
  origin = "https://mimi.test";
const omi = {
  provider: "omi",
  label: "Desk",
  paths: ["omi-push", "omi-rest"],
  options: { uid: "same" },
  credentials: { OMI_API_KEY: "omi-test" },
};
const vault = { provider: "onemira", label: "vault", paths: ["onemira-okf"] };
let cookie: string;
async function call(
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
  config?: Env,
) {
  const req = new Request(origin + "/api" + path, {
    method,
    headers: { cookie, "x-requested-with": "test", ...headers },
    body: body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body),
  });
  return config ? app.fetch(req, config) : exports.default.fetch(req);
}
async function result<T>(response: Promise<Response>, status = 200) {
  const r = await response,
    value = (await r.json()) as T;
  expect(r.status, JSON.stringify(value)).toBe(status);
  return value;
}
const list = (config?: Env) => result<Catalog>(call("/recorders", "GET", undefined, {}, config));
const create = (input: unknown, config?: Env) => result<Saved>(call(root, "POST", input, {}, config), 201);
const match = (revision: number) => ({ "If-Match": `"${revision}"` });
const issue = (id: string, revision = 1, replace = false, config?: Env) =>
  result<Issued>(call(root + "/" + id + "/bridge-token", "POST", { replace }, match(revision), config));
const hookPath = (url: string) => new URL(url).pathname.replace(/^\/api\//, "/");
const hook = (
  url: string,
  token: string,
  query = "?uid=same",
  value: object = { discarded: true },
  config?: Env,
) =>
  call(
    hookPath(url) + query,
    "POST",
    value,
    { "X-OpenMimi-Webhook-Token": token, "content-type": "application/json" },
    config,
  );
beforeAll(async () => {
  cookie = (await call("/login", "POST", { password: "correct horse" })).headers
    .get("set-cookie")!
    .split(";")[0]!;
  await call("/session");
  serveKeys();
});
afterAll(() => vi.unstubAllGlobals());

test("Access isolates even administrators, scopes jobs and destinations, and never remaps owners", async () => {
  const a = person("owner@test"),
    b = person("admin@test", { ...access, ADMIN_EMAIL: "admin@test" });
  const owner = await idOf(a),
    other = await idOf(b);
  const {
    connection: { id },
    webhookSecret,
    webhookUrl,
  } = await result<Saved>(a(root, "POST", omi), 201);
  const second = await result<Saved>(b(root, "POST", omi), 201);
  expect(second.webhookUrl).not.toBe(webhookUrl);
  expect((await hook(webhookUrl!, second.webhookSecret!, "?uid=same", {}, access)).status).toBe(401);
  expect((await hook(webhookUrl!, webhookSecret!, "?uid=same", undefined, access)).status).toBe(204);
  expect((await hook(webhookUrl!, webhookSecret!)).status).toBe(401);
  expect(JSON.stringify(await result(b("/recorders")))).not.toContain(id);
  expect(JSON.stringify(await list())).not.toContain(id);
  for (const [method, suffix] of [
    ["PATCH", ""],
    ["DELETE", ""],
    ["POST", "/test"],
    ["POST", "/rotate-webhook"],
    ["POST", "/bridge-token"],
    ["DELETE", "/bridge-token"],
  ] as const)
    expect(
      await result(b(root + "/" + id + suffix, method, method === "DELETE" ? undefined : {}), 404),
    ).toMatchObject({ code: "connection_not_found" });
  for (const suffix of [
    "list",
    "import",
    "sync",
    "pull",
    "live/start",
    "live/abc/finish",
    "uploads/x/finish",
  ])
    expect((await b("/recorders/" + id + "/" + suffix, "POST", {})).status).toBe(404);
  expect((await b("/recorders/" + id + "/uploads/x/parts/1", "PUT", new Uint8Array(3))).status).toBe(404);
  await env.DB.prepare(
    "INSERT INTO recorder_jobs(id,user_id,source_id,provider,operation,state,created_at) VALUES ('private',?,?,'omi','sync','done',1)",
  )
    .bind(owner, id)
    .run();
  expect((await b("/recorders/jobs/private")).status).toBe(404);
  await env.DB.prepare("INSERT INTO folders(id,name,created_at,owner_id) VALUES ('parent','Shared',0,?)")
    .bind(other)
    .run();
  await env.DB.prepare(
    "INSERT INTO folders(id,name,parent_id,created_at,owner_id) VALUES ('child','Mine','parent',0,?)",
  )
    .bind(owner)
    .run();
  await env.DB.prepare("INSERT INTO grants(user_id,folder_id,level,created_at) VALUES (?,'parent',2,0)")
    .bind(owner)
    .run();
  const folder = (folderId: string) => ({ ...vault, options: { folderId } });
  expect((await a(root, "POST", folder("parent"))).status).toBe(403);
  const mine = (await result<Saved>(a(root, "POST", folder("child")), 201)).connection;
  const { bridgeToken } = await result<Issued>(
    a(root + "/" + mine.id + "/bridge-token", "POST", { replace: false }, match(mine.revision)),
  );
  const headers = { "X-Recorder-Bridge-Token": bridgeToken };
  expect((await call("/recorders/" + mine.id + "/import", "POST", local, headers)).status).toBe(401);
  await env.DB.prepare("UPDATE folders SET owner_id=? WHERE id='child'").bind(other).run();
  expect(
    (await a("/recorders/" + mine.id + "/import", "POST", { recording: local, expectedFolderId: "child" }))
      .status,
  ).toBe(403);
  expect((await call("/recorders/" + mine.id + "/import", "POST", local, headers, access)).status).toBe(403);
  await env.DB.prepare("DELETE FROM folders WHERE id='child'").run();
  expect((await a(root + "/" + mine.id + "/test", "POST", {})).status).toBe(403);
  expect((await a(root + "/" + mine.id, "PATCH", { options: { folderId: null } })).status).toBe(200);
  expect((await call("/recorders/" + mine.id + "/import", "POST", local, headers, access)).status).toBe(401);
  expect(
    (await a("/recorders/" + mine.id + "/import", "POST", { recording: local, expectedFolderId: null }))
      .status,
  ).toBe(201);
});

test("catalog merges masked read-only env and DB, survives malformed fallback and missing ring", async () => {
  const config = { ...env, ENCRYPTION_KEY: "" };
  const { connection } = await create(vault, config);
  const { id } = connection;
  const catalog = await list(config);
  expect(catalog.sources.map((s) => s.managedBy)).toEqual(["user", "env", "env", "env"]);
  expect(catalog.sources[1]).not.toHaveProperty("options");
  const broken = { ...config, RECORDER_SOURCES: "{" };
  expect(await list(broken)).toMatchObject({ envError: true, sources: [connection] });
  const disabled = {
    ...config,
    RECORDER_SOURCES: JSON.stringify([{ id: "z".repeat(64), userId: "everyone", paths: ["omi-rest"] }]),
  };
  expect((await list(disabled)).sources[1]?.paths).toEqual([]);
  expect((await call(root + "/omi", "DELETE")).status).toBe(403);
  expect((await call("/recorders/omi/list", "POST", {}, {}, config)).status).toBe(200);
  expect(
    (
      await call(
        "/recorders/" + id + "/import",
        "POST",
        { recording: local, expectedFolderId: null },
        {},
        broken,
      )
    ).status,
  ).toBe(201);
  expect((await issue(id, 1, false, config)).bridgeToken).toMatch(/^omb_/);
  for (const input of [omi, { ...omi, paths: ["omi-push"], credentials: undefined }])
    expect(await result(call(root, "POST", input, {}, config), 503)).toMatchObject({
      code: "encryption_unavailable",
    });
  const mixed = (
    await create({
      ...vault,
      paths: [...vault.paths, "onemira-mcp"],
      options: { endpoint: "https://mcp.test/" },
      credentials: { ONEMIRA_MCP_TOKEN: "discover" },
    })
  ).connection;
  expect(
    (
      await call(
        "/recorders/" + mixed.id + "/import",
        "POST",
        { recording: local, expectedFolderId: null },
        {},
        config,
      )
    ).status,
  ).toBe(201);
  for (const suffix of ["list", "pull", "sync"])
    expect((await call("/recorders/" + mixed.id + "/" + suffix, "POST", {}, {}, config)).status).toBe(503);
  expect(
    (await call(root + "/" + mixed.id, "PATCH", { paths: vault.paths, options: { endpoint: null } })).status,
  ).toBe(400);
  expect(
    (
      await call(
        root + "/" + mixed.id,
        "PATCH",
        { credentials: null, options: { endpoint: null, local: true } },
        {},
        config,
      )
    ).status,
  ).toBe(200);
  expect((await call(root + "/" + id, "DELETE", undefined, match(2), config)).status).toBe(204);
  expect((await call(root + "/" + id, "DELETE")).status).toBe(404);
});

test("management rejects foreign fields, unsupported hardware and credential forwarding", async () => {
  const dock = {
    label: "Dock",
    provider: "hidock",
    paths: ["hidock-jensen"],
    options: { model: "H1E", firmware: "6.2.5", unofficial: true, experimental: true },
  };
  const pocket = {
    label: "PKT01",
    provider: "pocket",
    paths: ["pocket-libre"],
    options: { model: "PKT01", firmware: "1.7", unofficial: true },
  };
  const mcp = {
    label: "MCP",
    provider: "essential",
    paths: ["essential-mcp"],
    options: { endpoint: "https://mcp.test/api", tools: { list: "list", detail: "detail" } },
    credentials: { ESSENTIAL_MCP_TOKEN: "discover" },
  };
  for (const invalid of [
    null,
    [],
    { userId: "foreign" },
    { provider: "other" },
    { paths: ["unknown"] },
    { paths: ["plaud-embedded"], provider: "plaud" },
    { paths: ["omi-rest", "omi-rest"] },
    { paths: ["pocket-rest"] },
    { label: "x\ny" },
    { options: { uid: "a", local: "true" } },
    { credentials: { OMI_API_KEY: "***" } },
    { credentials: { OMI_API_KEY: "Bearer key" } },
    { credentials: { other: "v" } },
    { credentials: null },
  ])
    expect(
      (await call(root, "POST", invalid && !Array.isArray(invalid) ? { ...omi, ...invalid } : invalid))
        .status,
    ).toBe(400);
  for (const options of [{ unofficial: false }, { experimental: false }, { firmware: "6.2.4" }])
    expect((await call(root, "POST", { ...dock, options: { ...dock.options, ...options } })).status).toBe(
      400,
    );
  for (const endpoint of [
    "http://mcp.test",
    "https://a:b@test.com",
    "https://127.0.0.1",
    "https://app.local",
    "https://a.com:4432",
    "https://a.test/?key=x",
    origin,
  ])
    expect((await call(root, "POST", { ...mcp, options: { ...mcp.options, endpoint } })).status).toBe(400);
  for (const host of ["*.example.com", "https://cdn.test", "cdn.local", "CDN.test", "127.0.0.1"])
    expect(
      (
        await call(root, "POST", {
          ...pocket,
          paths: ["pocket-rest"],
          options: { audioHosts: [host] },
          credentials: { POCKET_API_KEY: "test" },
        })
      ).status,
    ).toBe(400);
  expect((await call(root, "POST", { label: "x".repeat(65536) })).status).toBe(413);
  for (const valid of [
    dock,
    pocket,
    { ...vault, paths: ["onemira-mcp"], options: { local: true } },
    { ...vault, provider: "clip", paths: ["clip-usb"] },
    { ...vault, provider: "plaud", paths: ["plaud-cli", "plaud-mcp"], options: { local: true } },
    { ...vault, provider: "omi", paths: ["omi-gatt"] },
  ]) {
    const { connection } = await create(valid);
    expect(await result(call(root + "/" + connection.id + "/test", "POST", {}))).toMatchObject({
      checked: "configuration",
    });
  }
  const {
    connection: { id },
  } = await create(mcp);
  const path = root + "/" + id;
  expect((await call(path, "PATCH", { options: { endpoint: "https://other.test" } })).status).toBe(400);
  expect((await call(path, "PATCH", { provider: "omi" })).status).toBe(400);
  const edits = await Promise.all(["a", "b"].map((label) => call(path, "PATCH", { label, revision: 1 })));
  expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await result(call(path + "/test", "POST", {}))).toMatchObject({
    checked: "vendor",
    connection: { status: "ready", lastSyncAt: null },
  });
  for (const name of ["write", "missing", "unannotated"]) {
    const options = { tools: { list: "list", detail: name } };
    expect(await result(call(path, "PATCH", { options }), 400)).toMatchObject({ code: "missing_credential" });
    await result(call(path, "PATCH", { options, credentials: mcp.credentials }));
    expect(await result(call(path + "/test", "POST", {}), 502)).toMatchObject({ code: "unsupported" });
  }
});

test("REST and discovery probes discard results, normalize upstream errors and keep secrets private", async () => {
  const counts = () =>
    Promise.all(
      ["meetings", "recorder_jobs", "recorder_checkpoints"].map((table) =>
        env.DB.prepare("SELECT count(*) AS n FROM " + table).first("n"),
      ),
    );
  const before = await counts();
  for (const input of [
    omi,
    { ...vault, provider: "pocket", paths: ["pocket-rest"], credentials: { POCKET_API_KEY: "pocket-test" } },
    {
      ...vault,
      provider: "plaud",
      paths: ["plaud-mcp"],
      credentials: { PLAUD_MCP_ACCESS_TOKEN: "discover" },
    },
    {
      ...vault,
      paths: ["onemira-mcp"],
      options: { endpoint: "https://mcp.test/" },
      credentials: { ONEMIRA_MCP_TOKEN: "discover" },
    },
  ]) {
    const { connection } = await create(input);
    expect(await result(call(root + "/" + connection.id + "/test", "POST", {}))).toMatchObject({
      checked: "vendor",
    });
  }
  for (const [token, code] of [
    ["fail-401", "reconnect"],
    ["fail-403", "reconnect"],
    ["fail-429", "unavailable"],
    ["fail-503", "unavailable"],
    ["malformed", "unsupported"],
  ] as const) {
    const { connection } = await create({ ...omi, credentials: { OMI_API_KEY: token } });
    const response = await result(call(root + "/" + connection.id + "/test", "POST", {}), 502);
    expect(response).toMatchObject({ code });
    expect(JSON.stringify(response)).not.toContain("private error");
  }
  expect(JSON.stringify(await list())).not.toMatch(/discover|fail-401|omi-test|ciphertext|token_hash/);
  expect(await counts()).toEqual(before);
});

test("Omi routes by connection and UID, accepts only one predecessor, and rebinds or disables immediately", async () => {
  expect([-1, 0, 300000, 300001].map(inGrace)).toEqual([false, true, true, false]);
  const { connection, webhookUrl: url, webhookSecret: secret } = await create(omi);
  const path = root + "/" + connection.id;
  const second = await create(omi);
  expect(await hook(url!, second.webhookSecret!).then((r) => r.status)).toBe(401);
  for (const query of ["", "?uid=other", "?uid=same&uid=same"])
    expect((await hook(url! + "/day", secret!, query)).status).toBe(401);
  expect((await hook(url!.replace("/omi/", "/pocket/"), secret!)).status).toBe(401);
  expect((await hook(url!.replace("hooks/recorders", "recorders/hooks") + "/memory", secret!)).status).toBe(
    401,
  );
  let revision = 1;
  const rotate = () => result<Rotation>(call(path + "/rotate-webhook", "POST", {}, match(revision++)));
  const first = await rotate();
  expect(first.webhookUrl).toBe(url);
  expect((await hook(url!, secret!)).status).toBe(204);
  const next = await rotate();
  expect((await hook(url!, secret!)).status).toBe(401);
  expect((await hook(url!, first.webhookSecret)).status).toBe(204);
  await env.DB.prepare("UPDATE recorder_connections SET rotated_at=? WHERE id=?")
    .bind(Date.now() - 300001, connection.id)
    .run();
  expect((await hook(url!, first.webhookSecret)).status).toBe(401);
  expect((await hook(url!, next.webhookSecret)).status).toBe(204);
  expect(JSON.stringify(await list())).not.toContain(next.webhookSecret);
  const { capture } = await result<{ capture: string }>(
    call("/recorders/" + connection.id + "/live/start", "POST", { sessionId: "s" }),
    201,
  );
  const rebound = await result<Saved>(call(path, "PATCH", { options: { uid: "new" } }));
  expect(
    await env.DB.prepare("SELECT id FROM recorder_sessions WHERE id=?").bind(capture).first(),
  ).toBeNull();
  expect(rebound.webhookUrl).not.toBe(url);
  expect((await hook(url!, next.webhookSecret)).status).toBe(401);
  await result(call(path, "PATCH", { paths: ["omi-rest"], options: { uid: null } }));
  expect((await hook(rebound.webhookUrl!, rebound.webhookSecret!, "?uid=new")).status).toBe(401);
  expect((await call(path + "/rotate-webhook", "POST", {}, match(5))).status).toBe(409);
  const again = await result<Saved>(call(path, "PATCH", { paths: omi.paths, options: { uid: "new" } }));
  expect(again.webhookUrl).toMatch(/\/omi\/wh_[a-f0-9]{64}$/);
  expect(again.webhookUrl).not.toBe(rebound.webhookUrl);
  expect(again.webhookSecret).not.toBe(rebound.webhookSecret);
  expect((await hook(again.webhookUrl!, again.webhookSecret!, "?uid=new")).status).toBe(204);
  expect((await env.FILES.list({ prefix: "recorder-staging/" })).objects).toHaveLength(0);
});

test("Pocket HMAC covers UTF-8 and whitespace, organization and replay are enforced", async () => {
  const created = await create({
    label: "Pocket",
    provider: "pocket",
    paths: ["pocket-push"],
    options: { uid: "test-user", organization: "org" },
  });
  const send = async (organization: string, tamper = false) => {
    const stamp = String(Date.now()),
      raw = JSON.stringify({ ...pocketHook, organization, extra: "声" }, null, 2),
      enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(created.webhookSecret!),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(stamp + "." + raw)));
    const signature = Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
    return exports.default.fetch(
      new Request(created.webhookUrl!, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-HeyPocket-Timestamp": stamp,
          "X-HeyPocket-Signature": signature,
        },
        body: raw + (tamper ? " " : ""),
      }),
    );
  };
  expect((await send("org", true)).status).toBe(401);
  expect((await send("wrong")).status).toBe(401);
  expect((await send("org")).status).toBe(202);
  expect((await send("org")).status).toBe(204);
  await vi.waitFor(async () =>
    expect(await env.DB.prepare("SELECT state FROM recorder_jobs").first("state")).toBe("done"),
  );
});

test("bridge tokens authorize only their own multipart and explicit attachment flows", async () => {
  const {
      connection: { id },
    } = await create(vault),
    other = (await create(vault)).connection.id;
  const { bridgeToken } = await issue(id),
    path = "/recorders/" + id;
  const headers = {
    cookie: "",
    "X-Recorder-Bridge-Token": bridgeToken,
    "X-Requested-With": "openmimi-bridge",
  };
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bridgeToken));
  expect(
    await env.DB.prepare("SELECT bridge_token_hash FROM recorder_connections WHERE id=?")
      .bind(id)
      .first("bridge_token_hash"),
  ).toBe(Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join(""));
  for (const denied of ["/session", "/recorders", "/meetings", "/recorders/jobs/x", path + "/import"])
    expect((await call(denied, "GET", undefined, { ...headers, cookie })).status).toBe(403);
  for (const denied of [
    root,
    root + "/" + id + "/test",
    path + "/sync",
    path + "/list",
    path + "/live/start",
    path + "/import/extra",
  ])
    expect((await call(denied, "POST", {}, { ...headers, cookie })).status).toBe(403);
  expect((await call(root + "/" + id, "DELETE", undefined, { ...headers, cookie })).status).toBe(403);
  const otherToken = (await issue(other)).bridgeToken;
  for (const target of ["vault", other])
    expect(
      (await call("/recorders/" + target + "/import", "POST", local, { ...headers, cookie })).status,
    ).toBe(401);
  for (const token of ["", bridgeToken + ",wrong", "omb_" + "x".repeat(43)])
    expect((await call(path + "/import", "POST", local, { "X-Recorder-Bridge-Token": token })).status).toBe(
      401,
    );
  const send = (value: unknown) => call(path + "/import", "POST", value, headers);
  await result(send(local), 201);
  for (const attach of [false, true]) {
    const recording = {
      ...local,
      externalId: attach ? local.externalId : "new",
      audio: { filename: "x.mp3", contentType: "audio/mpeg", size: 4 },
    };
    const upload = await result<{ id: string; claim: string }>(send({ recording, attach }), 201);
    const prefix = path + "/uploads/" + upload.id,
      proof = { ...headers, "X-Recorder-Claim": upload.claim };
    const bytes = new Uint8Array([73, 68, 51, 4]);
    expect(
      (await call(prefix + "/parts/1", "PUT", bytes, { ...proof, "X-Recorder-Claim": "wrong" })).status,
    ).toBe(409);
    const otherPath = prefix.replace(id, other);
    expect(
      (await call(otherPath + "/parts/1", "PUT", bytes, { ...proof, "X-Recorder-Bridge-Token": otherToken }))
        .status,
    ).toBe(404);
    expect((await call(path + "/uploads/unknown/parts/1", "PUT", bytes, proof)).status).toBe(404);
    const part = await result(call(prefix + "/parts/1", "PUT", bytes, proof));
    expect((await call(prefix + "/finish", "POST", { recording, parts: [part] }, proof)).status).toBe(200);
  }
  for (const [body, status] of [
    [{}, 400],
    [{ replace: false }, 409],
  ] as const)
    expect((await call(root + "/" + id + "/bridge-token", "POST", body, match(2))).status).toBe(status);
  expect((await send(local)).status).toBe(200);
  headers["X-Recorder-Bridge-Token"] = (await issue(id, 2, true)).bridgeToken;
  expect(
    (await call(path + "/import", "POST", local, { "X-Recorder-Bridge-Token": bridgeToken })).status,
  ).toBe(401);
  expect((await send(local)).status).toBe(200);
  expect((await call(root + "/" + id + "/bridge-token", "DELETE", undefined, match(3))).status).toBe(204);
  expect((await send(local)).status).toBe(401);
  headers["X-Recorder-Bridge-Token"] = (await issue(id, 4)).bridgeToken;
  await result(call(root + "/" + id, "PATCH", { paths: ["onemira-mcp"], options: { local: true } }));
  expect((await send(local)).status).toBe(401);
});

test("workflow pages converge with push and disconnect retains imports while fencing jobs", async () => {
  const {
    connection: { id },
    webhookUrl,
    webhookSecret,
  } = await create(omi);
  const sync = async () => {
    const { job } = await result<{ job: string }>(
      call("/recorders/" + id + "/sync", "POST", { limit: 1 }),
      202,
    );
    await vi.waitFor(
      async () => expect(await result(call("/recorders/jobs/" + job))).toMatchObject({ state: "done" }),
      { timeout: 5000 },
    );
  };
  await sync();
  expect((await list()).checkpoints?.[0]?.more).toBe(1);
  await sync();
  expect((await list()).checkpoints?.[0]?.more).toBe(0);
  expect((await hook(webhookUrl!, webhookSecret!, "?uid=same", conversation)).status).toBe(202);
  await vi.waitFor(async () =>
    expect(
      await env.DB.prepare("SELECT state FROM recorder_jobs WHERE operation='event' AND source_id=?")
        .bind(id)
        .first("state"),
    ).toBe("done"),
  );
  expect((await list()).sources[0]?.lastSyncAt).toBeTruthy();
  const enqueue = (job: string, created: number) =>
    env.DB.prepare(
      `INSERT INTO recorder_jobs(id,user_id,source_id,provider,operation,state,input,created_at)
    VALUES (?,'everyone',?,'omi','event','running','{"operation":"event","ingestRevision":1}',?)`,
    )
      .bind(job, id, created)
      .run();
  await enqueue("old", Date.now() - 86400001);
  await cleanup(env);
  expect((await list()).sources.find((s) => s.id === id)?.lastError).toBe("unavailable");
  await enqueue("stale", Date.now());
  await result(call(root + "/" + id, "PATCH", { options: { uid: "changed" } }));
  await expect(runJob(env, "stale")).rejects.toMatchObject({ code: "configuration_changed" });
  expect((await call(root + "/" + id, "DELETE", undefined, match(2))).status).toBe(204);
  expect(await result(call("/recorders/jobs/stale"))).toMatchObject({
    state: "failed",
    result: { code: "disconnected" },
  });
  expect((await list()).checkpoints).toEqual([]);
  expect(
    await env.DB.prepare("SELECT count(*) AS n FROM recorder_items WHERE source_id=?").bind(id).first("n"),
  ).toBe(1);
  expect(await env.DB.prepare("SELECT id FROM meetings").first()).toBeTruthy();
});

test("legacy provider callbacks require a unique enabled profile, both shipped prefixes remain env-only", async () => {
  const legacy = origin + "/api/hooks/recorders/omi";
  const config = (ids: string[]) => ({
    ...env,
    ENCRYPTION_KEY: "",
    RECORDER_SOURCES: JSON.stringify(
      ids.map((id) => ({ id, userId: "everyone", paths: ["omi-push"], uid: "same" })),
    ),
    RECORDER_CREDENTIALS: JSON.stringify(
      Object.fromEntries(ids.map((id) => [id, { OMI_WEBHOOK_SECRET: "proof-" + id }])),
    ),
  });
  for (const ids of [[], ["one", "two"]])
    expect((await hook(legacy, "proof-one", "?uid=same", undefined, config(ids))).status).toBe(401);
  const one = config(["one"]);
  expect((await hook(legacy, "proof-one", "?uid=same", undefined, one)).status).toBe(204);
  for (const prefix of ["hooks/recorders", "recorders/hooks"]) {
    const path = origin + "/api/" + prefix + "/omi/one/";
    expect((await hook(path + "day", "proof-one", "", undefined, one)).status).toBe(204);
    expect((await hook(path + "memory", "proof-one", "?uid=same", undefined, one)).status).toBe(204);
    expect((await hook(path + "day", "proof-one", "?uid=wrong", undefined, one)).status).toBe(401);
  }
});

test("hook proof grace uses exact time boundaries and the rate limiter runs before keyring or vendor work", async () => {
  const { connection, webhookUrl, webhookSecret } = await create(omi);
  const path = root + "/" + connection.id;
  const rotation = await result<Rotation>(call(path + "/rotate-webhook", "POST", {}, match(1)));
  const clock = vi.spyOn(Date, "now");
  try {
    for (const [age, status] of [
      [-1, 401],
      [0, 204],
      [300000, 204],
      [300001, 401],
    ] as const) {
      clock.mockReturnValue(rotation.rotatedAt + age);
      expect((await hook(webhookUrl!, webhookSecret!, "?uid=same", undefined, env)).status).toBe(status);
    }
  } finally {
    clock.mockRestore();
  }
  const limit = vi.fn(async (_: { key: string }) => ({ success: false }));
  const config = { ...env, ENCRYPTION_KEY: "", RECORDER_LIMIT: { limit } };
  expect((await hook(webhookUrl!, rotation.webhookSecret, "?uid=same", undefined, config)).status).toBe(429);
  expect((await call(path + "/test", "POST", {}, {}, config)).status).toBe(429);
  const device = (await create(vault)).connection;
  const { bridgeToken } = await issue(device.id);
  expect(
    (
      await call(
        "/recorders/" + device.id + "/import",
        "POST",
        local,
        { "X-Recorder-Bridge-Token": bridgeToken },
        config,
      )
    ).status,
  ).toBe(429);
  expect(limit.mock.calls.map(([arg]) => arg.key.split("/")[0])).toEqual(["hook", "test", "bridge"]);
  const missing = { ...env, ENCRYPTION_KEY: "broken" };
  expect(
    await result(hook(webhookUrl!, rotation.webhookSecret, "?uid=same", undefined, missing), 503),
  ).toMatchObject({ code: "encryption_unavailable" });
  expect(await result(call(path + "/test", "POST", {}, {}, missing), 503)).toMatchObject({
    code: "encryption_unavailable",
  });
  expect((await list()).sources.find((s) => s.id === connection.id)?.lastError).toBe("encryption");
  expect((await call(path + "/rotate-webhook", "POST", {}, match(2), missing)).status).toBe(503);
  const test = await result(call(path + "/test", "POST", {}));
  expect(test).toMatchObject({ connection: { status: "ready", lastError: null, lastSyncAt: null } });
});

test("disconnect removes only this capture's staging and fences outstanding multipart claims", async () => {
  const first = await create(omi),
    second = await create(omi);
  const start = async (id: string) =>
    result<{ capture: string }>(
      call("/recorders/" + id + "/live/start", "POST", { sessionId: "equal" }),
      201,
    );
  const a = await start(first.connection.id),
    b = await start(second.connection.id);
  const audio = (source: Saved) =>
    call(hookPath(source.webhookUrl!) + "/audio?uid=same&sample_rate=16000", "POST", new Uint8Array(4), {
      "content-type": "application/octet-stream",
      "X-OpenMimi-Webhook-Token": source.webhookSecret!,
      "X-Delivery-Id": "one",
    });
  for (const s of [first, second]) {
    expect((await audio(s)).status).toBe(202);
    expect((await audio(s)).status).toBe(204);
  }
  expect((await call(root + "/" + first.connection.id, "DELETE", undefined, match(1))).status).toBe(204);
  expect((await audio(first)).status).toBe(401);
  const staged = async (capture: string) =>
    (await env.FILES.list({ prefix: "recorder-staging/" + capture })).objects;
  expect(await staged(a.capture)).toHaveLength(0);
  expect(await staged(b.capture)).toHaveLength(1);
  expect((await call(root + "/" + second.connection.id, "DELETE", undefined, match(1))).status).toBe(204);
  const {
      connection: { id },
    } = await create(vault),
    { bridgeToken } = await issue(id);
  const recording = { ...local, audio: { filename: "file.mp3", contentType: "audio/mpeg", size: 4 } };
  const upload = await result<{ id: string; claim: string }>(
    call("/recorders/" + id + "/import", "POST", { recording, expectedFolderId: null }),
    201,
  );
  const path = "/recorders/" + id + "/uploads/" + upload.id;
  const headers = { "X-Recorder-Claim": upload.claim };
  expect((await call(root + "/" + id, "DELETE", undefined, match(2))).status).toBe(204);
  expect((await call(path + "/parts/1", "PUT", new Uint8Array(4), headers)).status).toBe(404);
  expect(
    (
      await call(
        path + "/finish",
        "POST",
        { recording, parts: [] },
        { ...headers, "X-Recorder-Bridge-Token": bridgeToken },
      )
    ).status,
  ).toBe(401);
  expect(await env.DB.prepare("SELECT status FROM meetings WHERE id=?").bind(upload.id).first("status")).toBe(
    "uploading",
  );
});

test("a changed ingestion configuration during list prevents cursor advancement and leaves the new status alone", async () => {
  const {
    connection: { id },
  } = await create(omi);
  const input = JSON.stringify({ operation: "sync", query: { limit: 1 }, selection: {}, ingestRevision: 1 });
  await env.DB.prepare(
    `INSERT INTO recorder_jobs(id,user_id,source_id,provider,operation,state,input,created_at)
    VALUES ('during','everyone',?,'omi','sync','running',?,?)`,
  )
    .bind(id, input, Date.now())
    .run();
  const before = fetch;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    expect(String(address)).toBe("https://api.omi.me/v1/dev/user/conversations?limit=1&offset=0");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer omi-test");
    await result(call(root + "/" + id, "PATCH", { credentials: { OMI_API_KEY: "other-key" } }));
    return Response.json([conversation]);
  });
  try {
    await expect(runJob(env, "during")).rejects.toMatchObject({ code: "configuration_changed" });
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
  expect(fetch).toBe(before);
  expect(
    await env.DB.prepare("SELECT * FROM recorder_checkpoints WHERE source_id=?").bind(id).first(),
  ).toBeNull();
  expect(await env.DB.prepare("SELECT * FROM recorder_items WHERE source_id=?").bind(id).first()).toBeNull();
  expect((await list()).sources.find((s) => s.id === id)).toMatchObject({
    status: "untested",
    lastSyncAt: null,
  });
  await call(root + "/" + id, "DELETE", undefined, match(2));
});

test("MCP test sends only the bearer and discovery requests, closes even on mismatch and rejects redirects", async () => {
  const {
    connection: { id },
  } = await create({
    ...vault,
    paths: ["onemira-mcp"],
    options: { endpoint: "https://mcp.test/service" },
    credentials: { ONEMIRA_MCP_TOKEN: "probe-only" },
  });
  const path = root + "/" + id + "/test";
  const calls: string[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    expect(String(url)).toBe("https://mcp.test/service");
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer probe-only");
    expect(headers.has("cookie") || headers.has("x-requested-with")).toBe(false);
    expect(init?.signal).toBeTruthy();
    expect(init?.redirect).toBe("manual");
    if (init?.method === "DELETE") {
      calls.push("delete");
      return new Response(null, { status: 204 });
    }
    const body = JSON.parse(String(init?.body));
    calls.push(body.method);
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    return Response.json(
      {
        jsonrpc: "2.0",
        id: body.id,
        result: body.method === "initialize" ? { protocolVersion: "2025-06-18" } : { tools: [] },
      },
      { headers: { "Mcp-Session-Id": "session" } },
    );
  });
  try {
    expect(await result(call(path, "POST", {}, {}, env), 502)).toMatchObject({ code: "unsupported" });
    expect(calls).toEqual(["initialize", "notifications/initialized", "tools/list", "delete"]);
    spy.mockResolvedValueOnce(Response.redirect("https://other.test/"));
    expect(await result(call(path, "POST", {}, {}, env), 502)).toMatchObject({ code: "unsupported" });
    spy.mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"));
    expect(await result(call(path, "POST", {}, {}, env), 502)).toMatchObject({ code: "unavailable" });
  } finally {
    spy.mockRestore();
  }
});

test("terminal sync denial preserves the last successful import and exposes only recovery codes", async () => {
  const {
    connection: { id },
    webhookSecret,
  } = await create(omi);
  const path = root + "/" + id;
  const run = async (state: string) => {
    const { job } = await result<{ job: string }>(call("/recorders/" + id + "/sync", "POST", {}), 202);
    await vi.waitFor(
      async () => {
        expect(await result(call("/recorders/jobs/" + job))).toMatchObject({ state });
      },
      { timeout: 5000 },
    );
    const row = await env.DB.prepare("SELECT input,result FROM recorder_jobs WHERE id=?").bind(job).first();
    expect(row?.input).toBeNull();
    expect(JSON.stringify(row)).not.toContain(webhookSecret);
    expect(JSON.stringify(row)).not.toMatch(/omi-test|fail-403|private error/);
    return (await list()).sources.find((s) => s.id === id)!;
  };
  const successful = await run("done");
  expect(successful.lastSyncAt).toBeTruthy();
  const { checkpoints } = await list();
  await result(call(path, "PATCH", { credentials: { OMI_API_KEY: "fail-403" } }));
  expect(await run("failed")).toMatchObject({
    status: "error",
    lastError: "reconnect",
    lastSyncAt: successful.lastSyncAt,
  });
  expect((await list()).checkpoints).toEqual(checkpoints);
  await result(call(path, "PATCH", { credentials: omi.credentials }));
  expect(await run("done")).toMatchObject({ status: "ready", lastError: null });
});

test("a wrong key fails closed for hosted access without blocking secret removal or disconnect", async () => {
  const wrong = { ...env, ENCRYPTION_KEY: "test:" + btoa("1".repeat(32)) };
  const { connection, webhookUrl, webhookSecret } = await create({
    ...omi,
    paths: [...omi.paths, "omi-gatt"],
  });
  const path = root + "/" + connection.id;
  const api = "/recorders/" + connection.id;
  expect((await list(wrong)).sources[0]).toEqual(connection);
  for (const route of [path + "/test", path + "/rotate-webhook", api + "/list", api + "/sync"])
    expect(await result(call(route, "POST", {}, match(1), wrong), 503)).toMatchObject({
      code: "decryption_failed",
    });
  expect(await result(hook(webhookUrl!, webhookSecret!, "?uid=same", undefined, wrong), 503)).toMatchObject({
    code: "decryption_failed",
  });
  const clear = { paths: ["omi-gatt"], credentials: { OMI_API_KEY: null }, options: { uid: null } };
  expect(await result(call(path, "PATCH", clear, {}, wrong))).toMatchObject({
    connection: { hasCredentials: false, hasWebhookSecret: false, webhookUrl: null, status: "untested" },
  });
  expect((await call(path, "DELETE", undefined, match(2), wrong)).status).toBe(204);
});

test("invalid or missing APP_URL hides callbacks without breaking the catalog or rotating a proof on edit", async () => {
  const push = await create(omi),
    device = await create(vault);
  const configured = await list({ ...env, APP_URL: origin });
  expect(configured.sources.find((s) => s.id === push.connection.id)).toMatchObject({
    webhookUrl: push.webhookUrl,
  });
  for (const APP_URL of ["", "invalid", "http://unsafe.test"]) {
    const config = { ...env, APP_URL };
    const catalog = await list(config);
    expect(catalog.sources.find((s) => s.id === push.connection.id)).toMatchObject({
      hasWebhookSecret: true,
      webhookUrl: null,
    });
    expect(catalog.sources).toContainEqual(device.connection);
    expect(catalog.sources.some((s) => s.managedBy === "env")).toBe(true);
    const edit = await result<Saved>(
      call(root + "/" + push.connection.id, "PATCH", { label: "Renamed" }, {}, config),
    );
    expect(edit.webhookSecret).toBeUndefined();
  }
  expect((await hook(push.webhookUrl!, push.webhookSecret!)).status).toBe(204);
});

test("MCP endpoint and mapping edits reset only this connection's checkpoints, credential renewals keep them", async () => {
  const options = { endpoint: "https://mcp.test/a", tools: { list: "list", detail: "detail" } };
  const credentials = { ESSENTIAL_MCP_TOKEN: "key" };
  const {
    connection: { id },
  } = await create({ label: "MCP", provider: "essential", paths: ["essential-mcp"], options, credentials });
  const seed = (source: string) =>
    env.DB.prepare("INSERT INTO recorder_checkpoints VALUES ('everyone',?,'filter','sensitive',1)")
      .bind(source)
      .run();
  const read = (source: string) =>
    env.DB.prepare("SELECT cursor FROM recorder_checkpoints WHERE source_id=?").bind(source).first("cursor");
  await seed("other");
  await seed(id);
  const edit = (patch: object) => result(call(root + "/" + id, "PATCH", patch));
  await edit({ credentials: { ESSENTIAL_MCP_TOKEN: "renewed" } });
  await edit({ options: { tools: { detail: "detail", list: "list" } } });
  expect(await read(id)).toBe("sensitive");
  await edit({ credentials, options: { endpoint: "https://mcp.test/b" } });
  expect(await read(id)).toBeNull();
  await seed(id);
  await edit({ credentials, options: { tools: { ...options.tools, cursorArg: "after" } } });
  expect(await read(id)).toBeNull();
  expect(await read("other")).toBe("sensitive");
});

test.each(["open", "sealed"])("moving Omi from private to shared discards the %s capture", async (state) => {
  const who = person("capture@test"),
    owner = await idOf(who);
  await env.DB.prepare(
    "INSERT OR IGNORE INTO folders(id,name,owner_id,everyone,created_at) VALUES ('private','Private',?,0,0),('shared','Shared',?,2,0)",
  )
    .bind(owner, owner)
    .run();
  const saved = await result<Saved>(
    who(root, "POST", { ...omi, options: { ...omi.options, folderId: "private" } }),
    201,
  );
  const path = "/recorders/" + saved.connection.id + "/live/";
  const { capture } = await result<{ capture: string }>(
    who(path + "start", "POST", { sessionId: "private" }),
    201,
  );
  const audio = () =>
    call(
      hookPath(saved.webhookUrl!) + "/audio?uid=same&sample_rate=16000",
      "POST",
      new Uint8Array(4),
      { "content-type": "application/octet-stream", "X-OpenMimi-Webhook-Token": saved.webhookSecret! },
      access,
    );
  expect((await audio()).status).toBe(202);
  if (state === "sealed")
    await env.DB.prepare("UPDATE recorder_sessions SET state='sealed' WHERE id=?").bind(capture).run();
  await result(who(root + "/" + saved.connection.id, "PATCH", { options: { folderId: "shared" } }));
  expect((await audio()).status).toBe(409);
  expect((await who(path + capture + "/finish", "POST", {})).status).toBe(409);
  expect(
    await env.DB.prepare("SELECT id FROM recorder_sessions WHERE id=?").bind(capture).first(),
  ).toBeNull();
  expect((await env.FILES.list({ prefix: "recorder-staging/" + capture })).objects).toHaveLength(0);
  expect(await env.DB.prepare("SELECT id FROM meetings WHERE folder_id='shared'").first()).toBeNull();
  expect(
    await env.DB.prepare("SELECT id FROM recorder_jobs WHERE source_id=?").bind(saved.connection.id).first(),
  ).toBeNull();
});

test.each(["omi", "pocket"])(
  "a slow %s body cannot retain an expired or displaced proof",
  async (provider) => {
    const saved = await create(
      provider === "omi"
        ? omi
        : { label: "Pocket", provider, paths: ["pocket-push"], options: { uid: "test-user" } },
    );
    const path = root + "/" + saved.connection.id;
    let revision = 1;
    const rotate = () => result<Rotation>(call(path + "/rotate-webhook", "POST", {}, match(revision++)));
    const deliver = async (secret: string, duringBody: () => Promise<void>) => {
      const headers = new Headers({ "content-type": "application/json" });
      const encoder = new TextEncoder(),
        raw = JSON.stringify(provider === "omi" ? conversation : pocketHook);
      if (provider === "omi") headers.set("X-OpenMimi-Webhook-Token", secret);
      else {
        const stamp = String(Date.now());
        const key = await crypto.subtle.importKey(
          "raw",
          encoder.encode(secret),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        );
        const bytes = new Uint8Array(
          await crypto.subtle.sign("HMAC", key, encoder.encode(stamp + "." + raw)),
        );
        headers.set("X-HeyPocket-Timestamp", stamp);
        headers.set(
          "X-HeyPocket-Signature",
          Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join(""),
        );
      }
      const body = new ReadableStream(
        {
          async pull(c) {
            await duringBody();
            c.enqueue(encoder.encode(raw));
            c.close();
          },
        },
        { highWaterMark: 0 },
      );
      return app.request(
        saved.webhookUrl! + (provider === "omi" ? "?uid=same" : ""),
        { method: "POST", headers, body },
        env,
      );
    };
    let current = "";
    expect(
      (
        await deliver(saved.webhookSecret!, async () => {
          await rotate();
          current = (await rotate()).webhookSecret;
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await deliver(current, async () => {
          await rotate();
          await env.DB.prepare("UPDATE recorder_connections SET rotated_at=? WHERE id=?")
            .bind(Date.now() - 300001, saved.connection.id)
            .run();
        })
      ).status,
    ).toBe(401);
    expect(
      await env.DB.prepare("SELECT id FROM recorder_jobs WHERE source_id=?")
        .bind(saved.connection.id)
        .first(),
    ).toBeNull();
    // A single rotation during delivery still permits the immediately preceding proof.
    const valid = await rotate();
    expect(
      (
        await deliver(valid.webhookSecret, async () => {
          await rotate();
        })
      ).status,
    ).toBe(202);
    await vi.waitFor(async () =>
      expect(
        await env.DB.prepare("SELECT state FROM recorder_jobs WHERE source_id=?")
          .bind(saved.connection.id)
          .first("state"),
      ).toBe("done"),
    );
  },
);

// Inject a competing request at the D1 transaction boundary, after all earlier
// permission checks and object-store work. The statements still run on real D1.
function beforeBatch(change: () => Promise<unknown>, number = 1): Env {
  const DB = {
    prepare: env.DB.prepare.bind(env.DB),
    async batch(statements: D1PreparedStatement[]) {
      if (--number === 0) await change();
      return env.DB.batch(statements);
    },
  } as D1Database;
  return { ...env, DB };
}

test.each(["event", "audio"])("webhook rotation during staging fences the %s write", async (kind) => {
  const saved = await create(omi),
    path = root + "/" + saved.connection.id;
  if (kind === "audio")
    await result(call("/recorders/" + saved.connection.id + "/live/start", "POST", { sessionId: "s" }), 201);
  const config = beforeBatch(() => result(call(path + "/rotate-webhook", "POST", {}, match(1))));
  const response =
    kind === "event"
      ? await hook(saved.webhookUrl!, saved.webhookSecret!, "?uid=same", conversation, config)
      : await call(
          hookPath(saved.webhookUrl!) + "/audio?uid=same&sample_rate=16000",
          "POST",
          new Uint8Array(4),
          { "content-type": "application/octet-stream", "X-OpenMimi-Webhook-Token": saved.webhookSecret! },
          config,
        );
  expect(response.status).toBe(409);
  expect((await env.FILES.list({ prefix: "recorder-staging/" })).objects).toHaveLength(0);
  expect(
    await env.DB.prepare("SELECT id FROM recorder_jobs WHERE source_id=?").bind(saved.connection.id).first(),
  ).toBeNull();
  expect(
    await env.DB.prepare(
      "SELECT * FROM recorder_chunks JOIN recorder_sessions ON capture=id WHERE source_id=?",
    )
      .bind(saved.connection.id)
      .first(),
  ).toBeNull();
});

const audio = { filename: "test.mp3", contentType: "audio/mpeg", size: 4 };
test.each(["attachment", "transcript", "audio", "move"])(
  "authorization changes at the final %s batch prevent publication and billing",
  async (mode) => {
    const {
        connection: { id },
      } = await create(vault),
      path = "/recorders/" + id;
    const headers = { cookie: "", "X-Recorder-Bridge-Token": (await issue(id)).bridgeToken };
    const attach = mode === "attachment" || mode === "move";
    if (attach) await result(call(path + "/import", "POST", local, headers), 201);
    const recording = { ...local, segments: mode === "audio" ? [] : local.segments, audio };
    const upload = await result<{ id: string; claim: string }>(
      call(path + "/import", "POST", { recording, attach }, headers),
      201,
    );
    const prefix = path + "/uploads/" + upload.id,
      proof = { ...headers, "X-Recorder-Claim": upload.claim };
    const part = await result(call(prefix + "/parts/1", "PUT", new Uint8Array(4), proof));
    await env.DB.prepare(
      "INSERT OR IGNORE INTO folders(id,name,created_at) VALUES ('shared','Shared',0)",
    ).run();
    const changed = vi.fn(async () => {
      if (mode === "move")
        return env.DB.prepare("UPDATE meetings SET folder_id='shared' WHERE id=?").bind(upload.id).run();
      if (mode === "transcript") return call(root + "/" + id, "DELETE", undefined, match(2));
      return call(root + "/" + id + "/bridge-token", "DELETE", undefined, match(2));
    });
    const config = beforeBatch(changed),
      start = vi.fn();
    config.PROCESS = { create: start } as unknown as Env["PROCESS"];
    const response = await call(prefix + "/finish", "POST", { recording, parts: [part] }, proof, config);
    expect(changed).toHaveBeenCalledOnce();
    expect(response.status).toBe(409);
    expect(start).not.toHaveBeenCalled();
    expect(
      await env.DB.prepare("SELECT status,size,run_id FROM meetings WHERE id=?").bind(upload.id).first(),
    ).toEqual({ status: attach ? "ready" : "uploading", size: attach ? 0 : 4, run_id: null });
    if (attach) expect(await env.FILES.head(upload.id + "/audio")).toBeNull();
    else {
      expect(
        await env.DB.prepare("SELECT state FROM recorder_items WHERE meeting_id=?")
          .bind(upload.id)
          .first("state"),
      ).toBe("reserved");
      for (const table of ["segments", "speakers"])
        expect(
          await env.DB.prepare("SELECT * FROM " + table + " WHERE meeting_id=?")
            .bind(upload.id)
            .first(),
        ).toBeNull();
    }
  },
);

test.each([null, "target"])(
  "attachments require the exact destination %s at reservation, retry and part upload",
  async (folderId) => {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO folders(id,name,created_at) VALUES ('target','Target',0)",
    ).run();
    const {
        connection: { id },
      } = await create({ ...vault, options: { folderId } }),
      path = "/recorders/" + id;
    const headers = { "X-Recorder-Bridge-Token": (await issue(id)).bridgeToken };
    const meeting = await result<{ id: string }>(call(path + "/import", "POST", local, headers), 201);
    const move = (to: string | null) =>
      env.DB.prepare("UPDATE meetings SET folder_id=? WHERE id=?").bind(to, meeting.id).run();
    const retry = () =>
      call(
        path + "/import",
        "POST",
        { recording: { ...local, audio }, attach: true, attempt: "one" },
        headers,
      );
    await move(folderId ? null : "target");
    expect((await retry()).status).toBe(409);
    expect(
      await env.DB.prepare("SELECT * FROM recorder_attachments WHERE meeting_id=?").bind(meeting.id).first(),
    ).toBeNull();
    await move(folderId);
    const { claim } = await result<{ claim: string }>(retry(), 201);
    await move(folderId ? null : "target");
    expect((await retry()).status).toBe(409);
    expect(
      (
        await call(path + "/uploads/" + meeting.id + "/parts/1", "PUT", new Uint8Array(4), {
          ...headers,
          "X-Recorder-Claim": claim,
        })
      ).status,
    ).toBe(404);
  },
);

test.each(["summary", "transcript"])(
  "provider %s enrichment rechecks the destination revision inside the write batch",
  async (kind) => {
    const {
      connection: { id },
    } = await create(omi);
    const source = await resolveSource(env, id, "everyone", "metadata"),
      user = await principal(env, source);
    const write = (config: Env, day: number, data: object) =>
      reserve(
        config,
        user,
        source,
        normalizeRecording({
          ...local,
          provider: "omi",
          kind: "conversations",
          revision: "2025-01-0" + day + "T00:00:00Z",
          ...data,
        }),
        crypto.randomUUID(),
        { authoritative: true },
      );
    const meeting = await write(env, 1, kind === "summary" ? {} : { segments: [], summary });
    await env.DB.prepare(
      "INSERT OR IGNORE INTO folders(id,name,created_at) VALUES ('target','Target',0)",
    ).run();
    const change = vi.fn(() => result(call(root + "/" + id, "PATCH", { options: { folderId: "target" } })));
    // The first batch attempts reservation, the second enriches the existing item.
    const resultAfterMove = await write(beforeBatch(change, 2), 2, { summary });
    expect(change).toHaveBeenCalledOnce();
    expect(resultAfterMove.status).toBe("existing");
    expect(
      await env.DB.prepare("SELECT updated_at FROM meetings WHERE id=?").bind(meeting.id).first(),
    ).toEqual({ updated_at: null });
    expect(
      await env.DB.prepare("SELECT revision FROM recorder_items WHERE meeting_id=?")
        .bind(meeting.id)
        .first("revision"),
    ).toBe(Date.parse("2025-01-01T00:00:00Z"));
    const sql =
      kind === "summary"
        ? "SELECT id FROM meetings WHERE id=? AND summary IS NOT NULL"
        : "SELECT idx FROM segments WHERE meeting_id=?";
    expect(await env.DB.prepare(sql).bind(meeting.id).first()).toBeNull();
  },
);

test("only one concurrent first-time bridge issuance succeeds and its proof stays valid", async () => {
  const {
    connection: { id },
  } = await create(vault);
  const generate = () => call(root + "/" + id + "/bridge-token", "POST", { replace: false }, match(1));
  const replies = await Promise.all([generate(), generate()]);
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  const { bridgeToken } = (await replies.find((r) => r.ok)!.json()) as Issued;
  expect((await generate()).status).toBe(409);
  expect(
    (await call("/recorders/" + id + "/import", "POST", local, { "X-Recorder-Bridge-Token": bridgeToken }))
      .status,
  ).toBe(201);
});

test("a destination change before the first local POST requires an explicit retry against the new folder", async () => {
  await env.DB.prepare("INSERT INTO folders(id,name,created_at) VALUES ('capture-target','Shared',0)").run();
  const { connection } = await create({ provider: "omi", label: "Local", paths: ["omi-gatt"] });
  const path = "/recorders/" + connection.id + "/import";
  const recording = {
    provider: "omi",
    kind: "live",
    externalId: "capture",
    title: "Omi live",
    createdAt: Date.now(),
    audio: { filename: "live.wav", contentType: "audio/wav", size: 48 },
  };
  const start = { recording, expectedFolderId: connection.folderId ?? null };
  const moved = await result<Saved>(
    call(root + "/" + connection.id, "PATCH", { options: { folderId: "capture-target" } }),
  );
  for (const body of [start, { recording }])
    expect(await result(call(path, "POST", body), 409)).toMatchObject({ code: "configuration_changed" });
  expect(
    await env.DB.prepare("SELECT * FROM recorder_items WHERE source_id=?").bind(connection.id).first(),
  ).toBeNull();
  expect(await env.DB.prepare("SELECT * FROM meetings WHERE folder_id='capture-target'").first()).toBeNull();
  const retry = await result<{ id: string }>(
    call(path, "POST", { recording, expectedFolderId: moved.connection.folderId }),
    201,
  );
  expect(
    await env.DB.prepare("SELECT folder_id FROM meetings WHERE id=?").bind(retry.id).first("folder_id"),
  ).toBe("capture-target");
});

test("stale confirmations cannot replace or revoke newer bridge and webhook proofs", async () => {
  const {
    connection: { id },
  } = await create(vault);
  const path = root + "/" + id + "/bridge-token";
  await issue(id);
  const current = await issue(id, 2, true);
  const push = await create(omi),
    webhook = root + "/" + push.connection.id + "/rotate-webhook";
  const rotation = await result<Rotation>(call(webhook, "POST", {}, match(push.connection.revision)));
  for (const headers of [match(2), {}]) {
    expect(await result(call(path, "POST", { replace: true }, headers), 409)).toMatchObject({
      code: "stale_connection",
    });
    expect(await result(call(path, "DELETE", undefined, headers), 409)).toMatchObject({
      code: "stale_connection",
    });
  }
  for (const headers of [match(push.connection.revision), {}])
    expect(await result(call(webhook, "POST", {}, headers), 409)).toMatchObject({ code: "stale_connection" });
  expect(
    (
      await call("/recorders/" + id + "/import", "POST", local, {
        "X-Recorder-Bridge-Token": current.bridgeToken,
      })
    ).status,
  ).toBe(201);
  for (const secret of [push.webhookSecret!, rotation.webhookSecret])
    expect((await hook(push.webhookUrl!, secret)).status).toBe(204);
});

test("disconnect checks the confirmed revision before and inside the cleanup transaction", async () => {
  const {
      connection: { id, revision },
    } = await create(omi),
    path = root + "/" + id;
  const { capture } = await result<{ capture: string }>(
    call("/recorders/" + id + "/live/start", "POST", { sessionId: "keep" }),
    201,
  );
  await env.DB.prepare("INSERT INTO recorder_checkpoints VALUES ('everyone',?,'filter','resume',0)")
    .bind(id)
    .run();
  await env.DB.prepare(
    `INSERT INTO recorder_jobs(id,user_id,source_id,provider,operation,state,input,created_at)
    VALUES ('keep','everyone',?,'omi','event','running','{}',?)`,
  )
    .bind(id, Date.now())
    .run();
  await env.FILES.put("recorder-staging/keep", "staged");
  const edit = vi.fn(() => result(call(path, "PATCH", { label: "Edited", revision })));
  expect(
    await result(call(path, "DELETE", undefined, match(revision), beforeBatch(edit)), 409),
  ).toMatchObject({ code: "stale_connection" });
  expect(edit).toHaveBeenCalledOnce();
  for (const headers of [match(revision), {}])
    expect(await result(call(path, "DELETE", undefined, headers), 409)).toMatchObject({
      code: "stale_connection",
    });
  expect(
    await env.DB.prepare("SELECT label FROM recorder_connections WHERE id=?").bind(id).first("label"),
  ).toBe("Edited");
  expect(
    await env.DB.prepare("SELECT cursor FROM recorder_checkpoints WHERE source_id=?")
      .bind(id)
      .first("cursor"),
  ).toBe("resume");
  expect(await env.DB.prepare("SELECT state,input FROM recorder_jobs WHERE id='keep'").first()).toEqual({
    state: "running",
    input: "{}",
  });
  expect(
    await env.DB.prepare("SELECT state FROM recorder_sessions WHERE id=?").bind(capture).first("state"),
  ).toBe("open");
  expect(await env.FILES.head("recorder-staging/keep")).toBeTruthy();
  expect((await call(path, "DELETE", undefined, match(revision + 1))).status).toBe(204);
  expect(await env.FILES.head("recorder-staging/keep")).toBeNull();
});

test("webhook paths ignore the developer origin and support explicit callback overrides", async () => {
  expect(env.APP_URL).toBe(origin);
  const config = { ...env, APP_URL: "http://localhost:8787" };
  const saved = await create(omi, config);
  expect(new URL(saved.webhookUrl!).origin).toBe(config.APP_URL);
  expect((await hook(saved.webhookUrl!, saved.webhookSecret!, "?uid=same", {}, config)).status).toBe(204);
});

test("without APP_URL the request origin supplies the URL on creation and rotation after a catalog reload", async () => {
  const config = { ...env, APP_URL: "" };
  const saved = await create(omi, config);
  expect(new URL(saved.webhookUrl!).origin).toBe(origin);
  const connection = (await list(config)).sources.find((s) => s.id === saved.connection.id);
  expect(connection).toMatchObject({ hasWebhookSecret: true, webhookUrl: null });
  const rotation = await result<Rotation>(
    call(
      root + "/" + saved.connection.id + "/rotate-webhook",
      "POST",
      {},
      match(saved.connection.revision),
      config,
    ),
  );
  expect(rotation.webhookUrl).toBe(saved.webhookUrl);
  expect(rotation.webhookSecret).not.toBe(saved.webhookSecret);
  expect((await hook(rotation.webhookUrl, rotation.webhookSecret, "?uid=same", {}, config)).status).toBe(204);
});

test("storage accepts audio only, ties the request to a destination and reserves one meeting per file", async () => {
  const { connection } = await create({ provider: "storage", label: "Drive", paths: ["storage-files"] });
  expect(connection).toMatchObject({ bridgeEligible: false, cloud: false, hasCredentials: false });
  const path = "/recorders/" + connection.id + "/import";
  const recording = {
    provider: "storage",
    kind: "files",
    title: "会議",
    externalId: "a".repeat(64),
    createdAt: Date.now(),
    audio: { filename: "会議.wav", contentType: "audio/wav", size: 1024 },
  };
  const input = { recording, expectedFolderId: null, attempt: "original" };
  expect((await call(path, "POST", { ...input, expectedFolderId: "changed" })).status).toBe(409);
  expect(
    (await call(path, "POST", { ...input, recording: { ...recording, segments: local.segments } })).status,
  ).toBe(400);
  const first = await result<{ id: string; claim: string }>(call(path, "POST", input), 201);
  expect(first.claim).toBeTruthy();
  expect(await result(call(path, "POST", input), 201)).toMatchObject({ claim: first.claim, id: first.id });
  expect(await result(call(path, "POST", { ...input, attempt: "other" }), 202)).toMatchObject({
    id: first.id,
    status: "pending",
  });
});

test("Comu account secrets stay in encrypted storage", async () => {
  const { connection } = await create({
    provider: "comu",
    label: "Comu",
    paths: ["comu-rest"],
    credentials: { COMU_API_KEY: "kb_example" },
  });
  expect(connection).toMatchObject({ cloud: true, hasCredentials: true, bridgeEligible: false });
  expect(JSON.stringify(await list())).not.toContain("kb_example");
  expect((await resolveSource(env, connection.id, "everyone", "cloud")).secrets.COMU_API_KEY).toBe(
    "kb_example",
  );
});

test("DOWAY connections require consent and accept only local, content-identified MP3 imports", async () => {
  const input = { label: "Card", provider: "doway", paths: ["doway-gatt"] };
  const options = { unofficial: true, experimental: true };
  for (const flags of [{}, { unofficial: true }, { experimental: true }]) {
    expect(await result(call(root, "POST", { ...input, options: flags }), 400)).toMatchObject({
      code: "opt_in_required",
    });
  }
  for (const data of [
    { credentials: { DOWAY_KEY: "unused" } },
    { options: { ...options, firmware: "228344" } },
    { paths: ["omi-gatt"] },
  ]) {
    await result(call(root, "POST", { ...input, options, ...data }), 400);
  }
  const { connection } = await create({ ...input, options });
  expect(connection).toMatchObject({
    provider: "doway",
    paths: input.paths,
    options,
    hasCredentials: false,
    bridgeEligible: false,
    cloud: false,
  });
  const path = "/recorders/" + connection.id + "/import";
  const audio = { filename: "clip.mp3", contentType: "audio/mpeg", size: 106732 };
  const valid = {
    provider: "doway",
    externalId: "a".repeat(64),
    kind: "files",
    createdAt: 1700000000000,
    audio,
  };
  for (const extra of [
    { externalId: "20250101111111" },
    { kind: "sessions" },
    { provider: "storage" },
    { audio: { ...audio, contentType: "audio/wav" } },
    { audio: { ...audio, size: 256 * 1024 * 1024 + 1 } },
    { segments: [{ text: "other", start: 1, end: 2 }] },
  ]) {
    await result(call(path, "POST", { recording: { ...valid, ...extra }, expectedFolderId: null }), 400);
  }
  await result(call(path, "POST", { recording: valid, expectedFolderId: null, attach: true }), 400);
  await result(call(path, "POST", { recording: valid, expectedFolderId: "stale" }), 409);
  expect(await result(call(path, "POST", { recording: valid, expectedFolderId: null }), 201)).toMatchObject({
    status: "pending",
  });
  expect((await call(root + "/" + connection.id, "DELETE", undefined, match(1))).status).toBe(204);
});

test.each(["missing metadata", "lost reply", "reopened tab", "wrong claim", "wrong size"])(
  "DOWAY checks the stored MP3 after multipart completion with %s",
  async (scenario) => {
    const start = vi.fn();
    const FILES = {
      head: env.FILES.head.bind(env.FILES),
      createMultipartUpload: env.FILES.createMultipartUpload.bind(env.FILES),
      resumeMultipartUpload(key: string, uploadId: string) {
        const upload = env.FILES.resumeMultipartUpload(key, uploadId);
        return {
          uploadPart: upload.uploadPart.bind(upload),
          async complete(parts: R2UploadedPart[]) {
            const object = await upload.complete(parts);
            if (scenario === "lost reply" || scenario === "reopened tab") throw new Error("Lost reply");
            if (scenario === "wrong claim" || scenario === "wrong size")
              await env.FILES.put(key, new Uint8Array(scenario === "wrong size" ? 3 : 4), {
                customMetadata: scenario === "wrong claim" ? { claim: "other" } : object.customMetadata,
              });
            // In production R2 can omit metadata from complete() even though head() has it.
            return { size: object.size };
          },
        };
      },
    } as unknown as R2Bucket;
    const who = person("retry-" + scenario.replaceAll(" ", "-") + "@test", {
      ...access,
      FILES,
      PROCESS: { create: start } as unknown as Env["PROCESS"],
    });
    const { connection } = await result<Saved>(
      who(root, "POST", {
        provider: "doway",
        label: "DOWAY",
        paths: ["doway-gatt"],
        options: { experimental: true, unofficial: true },
      }),
      201,
    );
    const path = "/recorders/" + connection.id,
      post = path + "/import?project=";
    const recording = {
      provider: "doway",
      kind: "files",
      externalId: "b".repeat(64),
      createdAt: 1700000000000,
      audio: { filename: "20261230183407.mp3", contentType: "audio/mpeg", size: 4 },
    };
    const body = { recording, expectedFolderId: null, attempt: "first" };
    const { id, claim } = await result<{ id: string; claim: string }>(who(post, "POST", body), 201);
    const prefix = path + "/uploads/" + id;
    const headers = { "X-Recorder-Claim": claim };
    const part = await result(
      who(prefix + "/parts/1?project=", "PUT", Uint8Array.of(73, 68, 51, 4), headers),
    );
    const again = { ...body, attempt: "new" };
    expect(await result(who(post, "POST", again), 202)).not.toHaveProperty("claim");
    const finish = await who(prefix + "/finish?project=", "POST", { recording, parts: [part] }, headers);
    if (scenario === "wrong claim" || scenario === "wrong size") {
      expect(finish.status).toBeGreaterThanOrEqual(400);
      expect((await who(post, "POST", body)).ok).toBe(false);
      expect(start).not.toHaveBeenCalled();
      return;
    }
    if (scenario === "missing metadata") expect(finish.status).toBe(202);
    else {
      expect(finish.status).toBe(503);
      expect(start).not.toHaveBeenCalled();
      const changed = { ...body, recording: { ...recording, title: "Other" } };
      expect((await who(post, "POST", changed)).status).toBe(409);
      expect(await result(who(post, "POST", scenario === "reopened tab" ? again : body))).toEqual({
        id,
        status: "existing",
      });
    }
    expect(await result(who(post, "POST", again))).toEqual({ id, status: "existing" });
    expect(start).toHaveBeenCalledTimes(1);
    expect(await result(who("/recorders/doway/imports"))).toEqual({
      items: [{ id, filename: recording.audio.filename, size: 4, folderId: null }],
    });
  },
);

test("DOWAY binds each file to its selected project and returns only the owner's saved recordings", async () => {
  const start = vi.fn();
  const appEnv = { ...access, PROCESS: { create: start } as unknown as Env["PROCESS"] };
  const owner = person("recordings@test", appEnv),
    other = person("colleague@test", appEnv);
  const mine = await idOf(owner),
    theirs = await idOf(other);
  await env.DB.prepare(
    `INSERT INTO folders (id,name,created_at,owner_id,everyone) VALUES
    ('doway-a','Project A',0,?,0),('doway-b','Project B',0,?,2),('doway-other','Read only',0,?,1)`,
  )
    .bind(mine, theirs, theirs)
    .run();
  const { connection } = await result<Saved>(
    owner(root, "POST", {
      provider: "doway",
      label: "DOWAY",
      paths: ["doway-gatt"],
      options: { experimental: true, unofficial: true, folderId: "doway-a" },
    }),
    201,
  );
  const path = "/recorders/" + connection.id;
  const recording = {
    provider: "doway",
    kind: "files",
    title: "Original",
    createdAt: 1700000000000,
    externalId: "f".repeat(64),
    audio: { filename: "20261230185252.mp3", contentType: "audio/mpeg", size: 4 },
  };
  // A one-time destination can use existing edit access. Persistent sources
  // still require ownership, including for a DOWAY connection.
  expect(
    (await owner(root + "/" + connection.id, "PATCH", { revision: 1, options: { folderId: "doway-b" } }))
      .status,
  ).toBe(403);
  const history = "/recorders/doway/imports";
  const input = { recording, expectedFolderId: "doway-b" };
  const dest = "?project=doway-b";
  const post = path + "/import";
  expect((await owner(post + dest, "POST", { ...input, expectedFolderId: "doway-a" })).status).toBe(409);
  expect(
    (await owner(post + "?project=doway-other", "POST", { ...input, expectedFolderId: "doway-other" }))
      .status,
  ).toBe(403);
  const { id, claim } = await result<{ id: string; claim: string }>(owner(post + dest, "POST", input), 201);
  expect(await result(owner(history))).toEqual({ items: [] });
  const proof = { "X-Recorder-Claim": claim };
  const data = new Uint8Array([73, 68, 51, 4]);
  const prefix = path + "/uploads/" + id;
  const part = prefix + "/parts/1";
  expect((await owner(part, "PUT", data, proof)).status).toBe(404);
  expect((await owner(part + "?project=", "PUT", data, proof)).status).toBe(404);
  await env.DB.prepare("UPDATE folders SET everyone=1 WHERE id='doway-b'").run();
  expect((await owner(part + dest, "PUT", data, proof)).status).toBe(403);
  await env.DB.prepare("UPDATE folders SET everyone=2 WHERE id='doway-b'").run();
  const receipt = await result(owner(part + dest, "PUT", data, proof));
  const finish = { recording, parts: [receipt] };
  expect((await owner(prefix + "/finish", "POST", finish, proof)).status).toBe(404);
  await env.DB.prepare("UPDATE folders SET everyone=0 WHERE id='doway-b'").run();
  expect((await owner(prefix + "/finish" + dest, "POST", finish, proof)).status).toBe(403);
  await env.DB.prepare("INSERT INTO grants (user_id,folder_id,level,created_at) VALUES (?,'doway-b',2,0)")
    .bind(mine)
    .run();
  expect(start).not.toHaveBeenCalled();
  expect(await result(owner(prefix + "/finish" + dest, "POST", finish, proof), 202)).toMatchObject({
    id,
    status: "created",
  });
  expect(start).toHaveBeenCalledTimes(1);
  const entry = { id, filename: recording.audio.filename, size: 4, folderId: "doway-b" };
  expect(await result(owner(history))).toEqual({ items: [entry] });
  expect(await result(owner(history + "?after=" + id))).toEqual({ items: [] });
  await env.DB.prepare("DELETE FROM grants WHERE user_id=? AND folder_id='doway-b'").bind(mine).run();
  expect(await result(owner(history))).toEqual({ items: [{ ...entry, folderId: null }] });
  expect(await result(other(history))).toEqual({ items: [] });
  expect(await result(call(history))).toEqual({ items: [] });
  expect(await result(owner(post + "?project=", "POST", { ...input, expectedFolderId: null }))).toMatchObject(
    { id, status: "existing" },
  );
  expect(
    (await result<Catalog>(owner("/recorders"))).sources.find((s) => s.id === connection.id),
  ).toMatchObject({ revision: 1, folderId: "doway-a" });
  await env.DB.prepare("UPDATE meetings SET title='Renamed',folder_id=NULL WHERE id=?").bind(id).run();
  expect(await result(owner(history))).toEqual({ items: [{ ...entry, folderId: null }] });
  await env.DB.prepare("UPDATE meetings SET deleted_at=1 WHERE id=?").bind(id).run();
  expect(await result(owner(history))).toEqual({ items: [{ ...entry, folderId: null, inTrash: true }] });
  expect(await result(other(history))).toEqual({ items: [] });
  const { connection: drive } = await result<Saved>(
    owner(root, "POST", { provider: "storage", label: "Drive", paths: ["storage-files"] }),
    201,
  );
  expect((await owner("/recorders/" + drive.id + "/import" + dest, "POST", input)).status).toBe(403);
});

test("Doway cleanup requires the owner's committed, intact original even if two files have the same size", async () => {
  const settings = { ...access, PROCESS: { create: vi.fn() } as unknown as Env["PROCESS"] };
  const owner = person("cleanup@test", settings);
  const other = person("other-cleanup@test", settings);
  const { connection } = await result<Saved>(
    owner(root, "POST", {
      provider: "doway",
      label: "Doway",
      paths: ["doway-gatt"],
      options: { experimental: true, unofficial: true },
    }),
    201,
  );
  const path = "/recorders/" + connection.id;
  const data = Uint8Array.of(73, 68, 51, 4);
  const check = {
    filename: "20261230183407.mp3",
    size: data.length,
    sha256: "875697501557841c577d32771acb29e50ce512c416ed9a3926f8f3abdaa3c081",
  };
  const recording = {
    provider: "doway",
    kind: "files",
    createdAt: 1700000000000,
    externalId: check.sha256,
    audio: { filename: check.filename, contentType: "audio/mpeg", size: check.size },
  };
  const { id, claim } = await result<{ id: string; claim: string }>(
    owner(path + "/import", "POST", { recording, expectedFolderId: null }),
    201,
  );
  const verify = "/recorders/doway/imports/" + id + "/verify";
  const verified = async (patch = {}, who = owner) => {
    const reply = await who(verify, "POST", { ...check, ...patch });
    expect(reply.headers.get("cache-control")).toContain("no-store");
    return (await result<{ verified: boolean }>(Promise.resolve(reply))).verified;
  };
  expect(await verified()).toBe(false);
  const prefix = path + "/uploads/" + id;
  const headers = { "X-Recorder-Claim": claim };
  const part = await result(owner(prefix + "/parts/1", "PUT", data, headers));
  await result(owner(prefix + "/finish", "POST", { recording, parts: [part] }, headers), 202);
  expect(await verified()).toBe(true);
  expect(await verified({}, other)).toBe(false);
  expect(await verified({ filename: "20261230183408.mp3" })).toBe(false);
  expect(await verified({ sha256: "0".repeat(64) })).toBe(false);
  expect(await verified({ size: data.length + 1 })).toBe(false);
  expect((await owner(verify, "POST", { ...check, sha256: "" })).status).toBe(400);
  const duringCheck = (change: () => Promise<unknown>) =>
    person("cleanup@test", {
      ...settings,
      FILES: {
        get: env.FILES.get.bind(env.FILES),
        async head(key: string) {
          await change();
          return env.FILES.head(key);
        },
      } as unknown as R2Bucket,
    });
  const trashed = duringCheck(() =>
    env.DB.prepare("UPDATE meetings SET deleted_at=1 WHERE id=?").bind(id).run(),
  );
  expect(await verified({}, trashed)).toBe(false);
  expect(await verified()).toBe(false);
  await env.DB.prepare("UPDATE meetings SET deleted_at=NULL, status='failed' WHERE id=?").bind(id).run();
  expect(await verified()).toBe(false);
  await env.DB.prepare("UPDATE meetings SET status='ready' WHERE id=?").bind(id).run();
  expect(await verified()).toBe(true);
  const replaced = duringCheck(() => env.FILES.put(id + "/audio", Uint8Array.of(73, 68, 51, 5)));
  expect(await verified({}, replaced)).toBe(false);
  expect(await verified()).toBe(false);
  await env.FILES.delete(id + "/audio");
  expect(await verified()).toBe(false);
});

test("A manual DOWAY import after permanent deletion recreates exactly one meeting", async () => {
  const start = vi.fn();
  const appEnv = { ...access, PROCESS: { create: start } as unknown as Env["PROCESS"] };
  const who = person("again@test", appEnv);
  const { connection } = await result<Saved>(
    who(root, "POST", {
      provider: "doway",
      label: "DOWAY",
      paths: ["doway-gatt"],
      options: { experimental: true, unofficial: true },
    }),
    201,
  );
  const path = "/recorders/" + connection.id;
  const recording = {
    provider: "doway",
    kind: "files",
    externalId: "d".repeat(64),
    createdAt: 1700000000000,
    audio: { filename: "20261230183407.mp3", contentType: "audio/mpeg", size: 4 },
  };
  const begin = (attempt: string) =>
    who(path + "/import?project=", "POST", { recording, attempt, expectedFolderId: null });
  const history = () => result(who("/recorders/doway/imports"));
  type Claim = { id: string; claim: string };
  async function complete({ id, claim }: Claim) {
    const p = path + "/uploads/" + id;
    const proof = { "X-Recorder-Claim": claim };
    const part = await result(who(p + "/parts/1?project=", "PUT", Uint8Array.of(73, 68, 51, 4), proof));
    await result(who(p + "/finish?project=", "POST", { recording, parts: [part] }, proof), 202);
    await env.DB.prepare("UPDATE meetings SET status='ready' WHERE id=?").bind(id).run();
  }
  const first = await result<Claim>(begin("first"), 201);
  await complete(first);
  const entry = { id: first.id, folderId: null, filename: recording.audio.filename, size: 4 };
  expect(await history()).toEqual({ items: [entry] });
  const trash = "/trash/" + first.id;
  expect((await who("/meetings/" + first.id, "DELETE")).status).toBe(204);
  expect(await history()).toEqual({ items: [{ ...entry, inTrash: true }] });
  expect(await result(begin("trashed"))).toMatchObject({ status: "skipped" });
  expect((await who(trash + "/restore", "POST")).status).toBe(204);
  expect(await history()).toEqual({ items: [entry] });
  expect(await result(begin("restored"))).toEqual({ id: first.id, status: "existing" });
  expect(start).toHaveBeenCalledTimes(1);
  expect((await who("/meetings/" + first.id, "DELETE")).status).toBe(204);
  expect((await who(trash, "DELETE")).status).toBe(204);
  expect(await history()).toEqual({ items: [] });
  const source = await resolveSource(appEnv, connection.id, await idOf(who), "metadata");
  const sync = await reserve(
    appEnv,
    await principal(appEnv, source),
    source,
    normalizeRecording(recording),
    "sync",
    { authoritative: true },
  );
  expect(sync.status).toBe("skipped");
  const requests = await Promise.all([begin("manual"), begin("second-tab")]);
  const replies = await Promise.all(requests.map((r) => r.json() as Promise<Claim>));
  expect(replies.filter((r) => r.claim)).toHaveLength(1);
  const next = replies.find((r) => r.claim)!;
  expect(next.id).not.toBe(first.id);
  expect(replies.every((r) => r.id === next.id)).toBe(true);
  await complete(next);
  expect(await history()).toEqual({ items: [{ ...entry, id: next.id }] });
  expect(await result(begin("again"))).toEqual({ id: next.id, status: "existing" });
  expect(start).toHaveBeenCalledTimes(2);
});

test("DOWAY rechecks inherited project edit access inside the reservation transaction", async () => {
  const email = "team-recorder@test";
  const who = person(email),
    admin = person("team-project@test");
  const mine = await idOf(who),
    theirs = await idOf(admin);
  await env.DB.prepare(
    `INSERT INTO folders(id,name,owner_id,created_at,everyone,parent_id)
    VALUES ('library-group','Team',?,0,1,NULL),('library-sub','Meeting notes',?,0,2,'library-group')`,
  )
    .bind(theirs, theirs)
    .run();
  const { connection } = await result<Saved>(
    who(root, "POST", {
      provider: "doway",
      label: "DOWAY",
      paths: ["doway-gatt"],
      options: { experimental: true, unofficial: true },
    }),
    201,
  );
  const url = "/recorders/" + connection.id + "/import?project=library-sub";
  const data = {
    expectedFolderId: "library-sub",
    recording: {
      provider: "doway",
      kind: "files",
      externalId: "b".repeat(64),
      createdAt: 1700000000000,
      audio: { filename: "20261230183407.mp3", contentType: "audio/mpeg", size: 4 },
    },
  };
  expect((await who(url, "POST", data)).status).toBe(403);
  const edit = () =>
    env.DB.prepare("INSERT INTO grants(user_id,folder_id,level,created_at) VALUES (?,'library-group',2,0)")
      .bind(mine)
      .run();
  await edit();
  const revoke = beforeBatch(() =>
    env.DB.prepare("DELETE FROM grants WHERE user_id=? AND folder_id='library-group'").bind(mine).run(),
  );
  expect((await person(email, { ...access, DB: revoke.DB })(url, "POST", data)).status).toBe(403);
  expect(await env.DB.prepare("SELECT 1 FROM recorder_items WHERE user_id=?").bind(mine).first()).toBeNull();
  await edit();
  expect((await who(url, "POST", data)).status).toBe(201);
});
