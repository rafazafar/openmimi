import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, test, vi } from "vitest";
import { digest } from "../../worker/recorders/store";
import { discard } from "../../worker/recorders/live";
import type { Meeting } from "../../shared/meetings";
import { conversation, local, pocketHook, summary } from "./fixtures/cloud";

let cookie = "";
function call(
  path: string,
  value?: unknown,
  headers: Record<string, string> = {},
  method = value === undefined ? "GET" : "POST",
  browser = true,
) {
  return exports.default.fetch(
    new Request("https://mimi.test/api" + path, {
      method,
      headers: {
        ...(browser ? { cookie, "x-requested-with": "test" } : {}),
        "content-type": "application/json",
        ...headers,
      },
      body:
        value instanceof Uint8Array
          ? (value as BodyInit)
          : typeof value === "string"
            ? value
            : JSON.stringify(value),
    }),
  );
}
beforeAll(async () => {
  cookie = (await call("/login", { password: "correct horse" })).headers.get("set-cookie")!.split(";")[0]!;
  await call("/session");
});
const details = async (id: string) => (await (await call("/meetings/" + id)).json()) as Meeting;
const result = async (response: Response, expected = 201) => {
  const data = (await response.json()) as {
    id: string;
    claim: string;
    job: string;
    status: string;
    capture: string;
  };
  expect(response.status, JSON.stringify(data)).toBe(expected);
  return data;
};
const settled = (job: string) =>
  vi.waitFor(
    async () => {
      const report = (await (await call("/recorders/jobs/" + job)).json()) as {
        state: string;
        result: { items: { id: string }[]; next?: string };
      };
      expect(report.state, JSON.stringify(report)).toBe("done");
      return report.result;
    },
    { timeout: 6000 },
  );
const vault = "/recorders/vault/import";
test("catalog requires a session, hides credentials, and browser mutation needs CSRF protection", async () => {
  expect((await call("/recorders", undefined, {}, "GET", false)).status).toBe(401);
  const r = await call("/recorders");
  expect(r.status).toBe(200);
  const data = await r.text();
  expect(data).toContain("plaud-embedded");
  expect(data).not.toMatch(/omi-hook|pocket-test|test-user|cdn.test/);
  expect((await call(vault, local, { cookie }, "POST", false)).status).toBe(400);
  expect((await call("/hooks/recorders/omi/omi/unknown", {}, {}, "POST", false)).status).toBe(400);
  expect((await call(vault, { ...local, url: "https://files.test" })).status).toBe(400);
  expect((await call("/recorders/omi/import", local)).status).toBe(403);
});
test("concurrent imports converge, text uses no object and deletion leaves a tombstone", async () => {
  const rs = await Promise.all([call(vault, local), call(vault, local)]);
  expect(rs.map((r) => r.status).sort()).toEqual([200, 201]);
  const [a, b] = await Promise.all(rs.map((r) => r.json() as Promise<{ id: string }>));
  const id = a!.id;
  expect(b!.id).toBe(id);
  expect(await details(id)).toMatchObject({
    status: "ready",
    stored: false,
    link: null,
    contentType: "text/plain",
    duration: null,
    speakers: { speaker_0: "Bob" },
  });
  expect(await env.FILES.head(id + "/audio")).toBeNull();
  expect((await call("/meetings/" + id + "/transcribe", { language: "auto" })).status).toBe(409);
  expect((await call("/meetings/" + id + "/audio")).status).toBe(404);
  await call("/meetings/" + id, undefined, {}, "DELETE");
  expect((await result(await call(vault, local), 200)).status).toBe("skipped");
  expect((await call("/trash/" + id, undefined, {}, "DELETE")).status).toBe(204);
  expect(
    await env.DB.prepare("SELECT state FROM recorder_items WHERE meeting_id IS NULL").first("state"),
  ).toBe("tombstone");
  expect((await result(await call(vault, local), 200)).id).toBeUndefined();
});
test("minutes alone stay editable without a fabricated transcript", async () => {
  const { id } = await result(await call(vault, { ...local, externalId: "minutes", segments: [], summary }));
  expect(await details(id)).toMatchObject({ status: "ready", segments: [], summary, rev: 1 });
  expect((await call("/meetings/" + id + "/summarize", {})).status).toBe(409);
});
test.each(["summary", "text", "both", "audio"])(
  "multipart %s routes are fenced and only audio alone starts processing",
  async (mode) => {
    const recording = {
      ...local,
      externalId: mode,
      segments: mode === "text" || mode === "both" ? local.segments : [],
      summary: mode === "summary" || mode === "both" ? summary : null,
      audio: { filename: "test.mp3", contentType: "audio/mpeg", size: 4 },
    };
    const payload = { recording, attempt: crypto.randomUUID() },
      { id, claim } = await result(await call(vault, payload));
    expect(await result(await call(vault, payload))).toMatchObject({ id, claim });
    const prefix = "/recorders/vault/uploads/" + id,
      bytes = Uint8Array.of(73, 68, 51, 4),
      headers = { "x-recorder-claim": claim };
    expect((await call("/meetings/" + id + "/complete", { parts: [] })).status).toBe(409);
    expect((await call(prefix + "/parts/1", bytes, {}, "PUT")).status).toBe(401);
    const part = await call(prefix + "/parts/1", bytes, headers, "PUT");
    expect(part.status).toBe(200);
    const parts = [await part.json()];
    expect(
      (await call(prefix + "/finish", { recording: { ...recording, title: "changed" }, parts }, headers))
        .status,
    ).toBe(409);
    await result(await call(prefix + "/finish", { recording, parts }, headers), mode === "audio" ? 202 : 200);
    expect((await env.FILES.head(id + "/audio"))?.size).toBe(4);
    expect((await result(await call(vault, payload), 200)).status).toBe("existing");
    if (mode === "audio")
      await vi.waitFor(async () => expect((await details(id)).status).toBe("ready"), { timeout: 6000 });
    else
      expect(await details(id)).toMatchObject({ status: "ready", stored: true, summary: recording.summary });
  },
);

const omi = (event: string, value: unknown, extra = "", headers = {}) =>
  call(
    "/hooks/recorders/omi/omi/" + event + "?uid=dev" + extra,
    value,
    { "X-OpenMimi-Webhook-Token": "omi-hook", ...headers },
    "POST",
    false,
  );
test("Omi verifies the account, converges with REST and advances one sync page", async () => {
  expect((await omi("memory", conversation, "", { "X-OpenMimi-Webhook-Token": "wrong" })).status).toBe(401);
  expect((await omi("memory", conversation, "&uid=x")).status).toBe(401);
  expect((await omi("memory", conversation)).status).toBe(202);
  expect((await omi("memory", conversation)).status).toBe(204);
  expect(
    (await omi("day", { id: "today", date: "2025-01-10", headline: "Today", overview: "Hello" })).status,
  ).toBe(202);
  const preview = await call("/recorders/omi/list", {});
  expect(await preview.json()).toMatchObject({ items: [{ externalId: "call-1" }] });
  const sync = async () => settled((await result(await call("/recorders/omi/sync", { limit: 1 }), 202)).job);
  const report = await sync();
  expect(report.next).toBe("1");
  expect((await details(report.items[0]!.id)).name).toBe("Standup");
  expect((await sync()).items).toEqual([]);
  expect(await env.DB.prepare("SELECT count(*) FROM meetings WHERE title='Standup'").first("count(*)")).toBe(
    1,
  );
});
test("failed webhook receipts allow one concurrent redelivery", async () => {
  const event = { ...conversation, id: "retry" };
  const receipt = await digest(["memory", event.id, event]);
  await env.DB.prepare(
    `INSERT INTO recorder_jobs (id,user_id,source_id,provider,operation,receipt,state,created_at)
    VALUES (?, 'everyone','omi','omi','event',?,'failed',?)`,
  )
    .bind(crypto.randomUUID(), receipt, Date.now())
    .run();
  const responses = await Promise.all([omi("memory", event), omi("memory", event)]);
  expect(responses.map((r) => r.status).sort()).toEqual([202, 204]);
});
test("live Omi capture preserves duplicate silence, requires correlation and seals a single WAV", async () => {
  const audio = () =>
    omi("audio", new Uint8Array(4), "&sample_rate=16000", { "content-type": "application/octet-stream" });
  expect((await audio()).status).toBe(409);
  const { capture } = await result(await call("/recorders/omi/live/start", { sessionId: "abc" }));
  expect((await audio()).status).toBe(202);
  expect((await audio()).status).toBe(202);
  expect((await omi("transcript", conversation.transcript_segments, "&session_id=other")).status).toBe(409);
  expect((await omi("transcript", conversation.transcript_segments, "&session_id=abc")).status).toBe(202);
  const { job } = await result(await call("/recorders/omi/live/" + capture + "/finish", {}), 202);
  const id = (await settled(job)).items[0]!.id;
  expect((await env.FILES.head(id + "/audio"))?.size).toBe(52);
  expect((await audio()).status).toBe(409);
});
test("Pocket verifies the timestamp and exact body, ignores unsigned cookies and replay", async () => {
  const raw = JSON.stringify(pocketHook, null, 1),
    stamp = String(Date.now()),
    encode = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encode.encode("pocket-hook"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encode.encode(stamp + "." + raw)));
  const headers = {
    "X-HeyPocket-Timestamp": stamp,
    "X-HeyPocket-Signature": Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join(""),
  };
  const send = (value: string) => call("/hooks/recorders/pocket/pocket", value, headers, "POST", false);
  expect((await send(raw + " ")).status).toBe(401);
  expect((await send(raw)).status).toBe(202);
  expect((await send(raw)).status).toBe(204);
});
test("Pocket audio download strips authorization and never stores the URL", async () => {
  const { job } = await result(
    await call("/recorders/pocket/pull", { externalId: "audio-id", selection: { audio: true } }),
    202,
  );
  const report = await settled(job);
  expect(await details(report.items[0]!.id)).toMatchObject({ stored: true, link: null, status: "ready" });
});

test("late audio requires an explicit owner action, never invokes ASR and keeps the existing minutes", async () => {
  const original = { ...local, externalId: "attach-1", summary };
  const { id } = await result(await call(vault, original));
  const recording = { ...original, audio: { filename: "added.wav", size: 4, contentType: "audio/wav" } };
  expect((await result(await call(vault, recording), 200)).status).toBe("existing");
  const { claim } = await result(await call(vault, { recording, attach: true }));
  const path = "/recorders/vault/uploads/" + id,
    headers = { "x-recorder-claim": claim };
  const part = await call(path + "/parts/1", new Uint8Array(4), headers, "PUT");
  expect(part.status).toBe(200);
  const done = await result(
    await call(path + "/finish", { recording, parts: [await part.json()] }, headers),
    200,
  );
  expect(done).toEqual({ id, status: "enriched" });
  expect(await details(id)).toMatchObject({ summary, rev: 1, status: "ready", stored: true });
});
test("live capture rejects odd or ambiguous deliveries and collapses only a repeated delivery ID", async () => {
  const { capture } = await result(await call("/recorders/omi/live/start", { sessionId: "short" }));
  const audio = (n: number, extra = "") =>
    omi("audio", new Uint8Array(n), "&sample_rate=16000" + extra, {
      "content-type": "application/octet-stream",
      "x-delivery-id": "first",
    });
  expect((await audio(4, "&session_id=")).status).toBe(409);
  expect((await audio(3)).status).toBe(400);
  expect((await audio(4, "&session_id=short&session_id=other")).status).toBe(400);
  expect((await audio(4)).status).toBe(202);
  expect((await audio(4)).status).toBe(204);
  expect(
    await env.DB.prepare("SELECT chunks,bytes FROM recorder_sessions WHERE id=?").bind(capture).first(),
  ).toEqual({ chunks: 1, bytes: 4 });
  await discard(env, capture);
});
test("losing an attachment race cleans up the uncommitted R2 object", async () => {
  const original = { ...local, externalId: "race" };
  const { id } = await result(await call(vault, original));
  const recording = { ...original, audio: { filename: "added.wav", size: 4, contentType: "audio/wav" } };
  const { claim } = await result(await call(vault, { recording, attach: true }));
  const path = "/recorders/vault/uploads/" + id,
    headers = { "x-recorder-claim": claim };
  const part = await call(path + "/parts/1", new Uint8Array(4), headers, "PUT");
  await env.DB.prepare("UPDATE meetings SET summary_rev=summary_rev+1 WHERE id=?").bind(id).run();
  expect((await call(path + "/finish", { recording, parts: [await part.json()] }, headers)).status).toBe(409);
  expect(await env.FILES.head(id + "/audio")).toBeNull();
  expect(await details(id)).toMatchObject({ status: "ready", stored: false });
});

test("cancelling an unfinished import releases its identity", async () => {
  const recording = {
    ...local,
    externalId: "cancel",
    audio: { filename: "clip.wav", size: 48, contentType: "audio/wav" },
  };
  const { id } = await result(await call(vault, recording));
  expect((await call("/meetings/" + id, undefined, {}, "DELETE")).status).toBe(204);
  expect((await result(await call(vault, recording))).id).not.toBe(id);
});

test("concurrent attachment retries share a claim only within one attempt", async () => {
  const original = { ...local, externalId: "concurrent" };
  await result(await call(vault, original));
  const recording = { ...original, audio: { filename: "add.wav", size: 48, contentType: "audio/wav" } };
  const attach = (attempt: string) => call(vault, { recording, attach: true, attempt });
  const [first, retry] = await Promise.all([
    attach("one").then((r) => result(r)),
    attach("one").then((r) => result(r)),
  ]);
  expect(first.claim).toBeTruthy();
  expect(retry.claim).toBe(first.claim);
  expect((await result(await attach("two"), 202)).claim).toBeUndefined();
});

test("live transcript limits apply before acknowledging a chunk", async () => {
  const { capture } = await result(await call("/recorders/omi/live/start", { sessionId: "limit" }));
  const send = () => omi("transcript", conversation.transcript_segments, "&session_id=limit");
  expect((await send()).status).toBe(202);
  const query = env.DB.prepare("SELECT transcript_bytes FROM recorder_sessions WHERE id=?").bind(capture);
  expect(await query.first("transcript_bytes")).toBe(
    new TextEncoder().encode(JSON.stringify(conversation.transcript_segments)).length,
  );
  await env.DB.prepare("UPDATE recorder_sessions SET transcript_bytes=4194304 WHERE id=?")
    .bind(capture)
    .run();
  expect((await send()).status).toBe(409);
  expect(
    await env.DB.prepare("SELECT chunks FROM recorder_sessions WHERE id=?").bind(capture).first("chunks"),
  ).toBe(1);
  await discard(env, capture);
});

test("failed transcription keeps a minutes-only import ready", async () => {
  const recording = {
    ...local,
    externalId: "failed-asr",
    segments: [],
    summary,
    audio: { filename: "bad.mp3", size: 6, contentType: "audio/mpeg" },
  };
  const { id, claim } = await result(await call(vault, recording));
  const path = "/recorders/vault/uploads/" + id,
    headers = { "x-recorder-claim": claim };
  const part = await call(path + "/parts/1", new TextEncoder().encode("REJECT"), headers, "PUT");
  await result(await call(path + "/finish", { recording, parts: [await part.json()] }, headers), 200);
  expect((await call("/meetings/" + id + "/transcribe", { language: "auto" })).status).toBe(202);
  await vi.waitFor(
    async () =>
      expect(await details(id)).toMatchObject({
        status: "ready",
        summary,
        error: expect.stringContaining("Unsupported audio"),
      }),
    { timeout: 6000 },
  );
});

test("invalid paths and unsupported sync filters fail before dispatch", async () => {
  expect((await call("/recorders/omi/pull", { externalId: "%2e%2e" })).status).toBe(400);
  expect((await call("/recorders/omi/sync", { kind: "memories", start: "2025-01-01" })).status).toBe(400);
  expect((await call("/recorders/omi/sync", { tags: ["one"] })).status).toBe(400);
});

test("expired captures reject late chunks and can be replaced before cleanup", async () => {
  const { capture } = await result(await call("/recorders/omi/live/start", { sessionId: "old" }));
  await env.DB.prepare("UPDATE recorder_sessions SET created_at=1 WHERE id=?").bind(capture).run();
  expect((await omi("transcript", conversation.transcript_segments, "&session_id=old")).status).toBe(409);
  const next = await result(await call("/recorders/omi/live/start", { sessionId: "new" }));
  await discard(env, capture);
  await discard(env, next.capture);
});
