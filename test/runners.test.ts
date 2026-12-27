import { postMinutes } from "../worker/discord";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import app from "../worker/index";
import { access, person, serveKeys } from "./people";
import { mergeTracks } from "../shared/transcript";
import { meetLink, type Job } from "../shared/runner";
beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());
const server = { ...access, ADMIN_EMAIL: "admin@example.com" },
  admin = person(server.ADMIN_EMAIL, server),
  member = person("member@example.com", server);
async function key() {
  const res = await admin("/runners", "POST", { name: "Mac" });
  expect(res.status).toBe(200);
  return res.json<{ id: string; secret: string }>();
}
function runner(secret: string, instance = "local") {
  return (path: string, body?: object, extra: Record<string, string> = {}) =>
    app.request(
      "https://mimi.test/p/runner" + path,
      {
        method: body instanceof Uint8Array ? "PUT" : body ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + secret,
          "x-instance": instance,
          "x-protocol": "1",
          "x-capacity": '{"test":1,"finish":1,"meet":1,"discord":1}',
          ...extra,
        },
        body: body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body),
      },
      env,
    );
}
test("only admins can issue or revoke keys, and the key is shown once", async () => {
  expect((await member("/runners", "POST", { name: "mine" })).status).toBe(403);
  const { id, secret } = await key();
  expect(secret).toMatch(/^omr_[a-f0-9]{64}$/);
  expect(await (await admin("/runners")).text()).not.toContain(secret);
  expect((await runner("omr_" + "0".repeat(64))("/load")).status).toBe(401);
  expect((await member("/runners/" + id, "DELETE")).status).toBe(403);
  expect((await runner(secret)("/claim", { services: ["test"] }, { "x-protocol": "0" })).status).toBe(409);
  expect((await admin("/runners/" + id, "DELETE")).status).toBe(204);
  expect((await runner(secret)("/load")).status).toBe(401);
});
test("members can check Meet capacity without runner details", async () => {
  const status = async () => (await member("/runners/meet")).json();
  expect(await status()).toEqual({ status: "missing" });
  const { id, secret } = await key();
  const client = runner(secret);
  const socket = (await client("/connect", undefined, { upgrade: "websocket" })).webSocket!;
  socket.accept();
  try {
    expect(await status()).toEqual({ status: "available" });
    expect((await member("/bots", "POST", { url: "https://meet.google.com/abc-defg-hij" })).status).toBe(200);
    const job = await (await client("/claim", { services: ["meet"] })).json<Job>();
    expect(await status()).toEqual({ status: "busy" });
    const path = "/meetings/" + job.id;
    expect(await (await member(path)).json()).toMatchObject({ retryMeetUrl: null });
    expect((await client("/jobs/" + job.id + "/end", { attempt: 1, failure: "notice-failed" })).status).toBe(
      204,
    );
    expect(await (await member(path)).json()).toMatchObject({
      retryMeetUrl: "https://meet.google.com/abc-defg-hij",
      error: "notice-failed",
    });
    await env.DB.prepare("UPDATE meetings SET everyone=2 WHERE id=?").bind(job.id).run();
    expect(await (await admin(path)).json()).toMatchObject({ retryMeetUrl: null });
  } finally {
    socket.close();
    await admin("/runners/" + id, "DELETE");
  }
});
test("only canonical meeting codes reach the browser", async () => {
  expect(meetLink("https://meet.google.com/abc-defg-hij?authuser=1")).toBe(
    "https://meet.google.com/abc-defg-hij",
  );
  for (const address of [
    "http://localhost",
    "https://meet.google.com@localhost/abc-defg-hij",
    "https://meet.google.com.evil/abc-defg-hij",
  ])
    expect(meetLink(address)).toBeNull();
  expect((await admin("/bots", "POST", { seconds: 1 })).status).toBe(503);
  expect((await app.request("https://mimi.test/p/discord", { method: "POST", body: "{}" }, env)).status).toBe(
    401,
  );
});
test("one of twenty claims wins, stale audio survives takeover, finish is independently leased", async () => {
  const { secret, id: keyId } = await key(),
    first = runner(secret);
  const socket = (await first("/connect", undefined, { upgrade: "websocket" })).webSocket!;
  expect(socket).toBeTruthy();
  socket.accept();
  try {
    const res = await admin("/bots", "POST", { seconds: 30 });
    expect(res.status).toBe(200);
    const { id } = await res.json<{ id: string }>();
    const claims = await Promise.all(
      Array.from({ length: 20 }, async (_, i) =>
        (await runner(secret, String(i))("/claim", { services: ["test"] })).json<Job | null>(),
      ),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
    const old = runner(secret, String(claims.findIndex(Boolean))),
      path = "/jobs/" + id;
    const put = (who: ReturnType<typeof runner>, attempt: number, n: number) =>
      who(path + "/" + attempt + "/mixed/" + n, new Uint8Array([1, 2]), {
        "content-length": "2",
        "x-at": "1000",
      });
    expect((await put(old, 1, 1)).status).toBe(204);
    expect((await put(old, 1, 1)).status).toBe(204);
    expect((await put(first, 1, 1)).status).toBe(403);
    await env.DB.prepare("UPDATE jobs SET lease=0 WHERE id=?").bind(id).run();
    const replacement = await (await first("/claim", { services: ["test"] })).json<Job>();
    expect(replacement.attempt).toBe(2);
    expect((await old(path + "/end", { attempt: 1 })).status).toBe(409);
    expect((await put(old, 1, 2)).status).toBe(204);
    expect((await put(first, 2, 1)).status).toBe(204);
    expect((await first(path + "/end", { attempt: 2 })).status).toBe(204);
    const job = await (await old("/claim", { services: ["finish"] })).json<Job>();
    expect(job.meeting).toBe(id);
    const pieces = "/jobs/" + job.id + "/pieces?attempt=1";
    expect((await first(pieces)).status).toBe(409);
    const list = await (await old(pieces)).json<{ piece: number }[]>();
    expect(list).toHaveLength(3);
    expect(new Uint8Array(await (await old(pieces + "&piece=" + list[0]!.piece)).arrayBuffer())).toEqual(
      new Uint8Array([1, 2]),
    );
    const closed = new Promise<void>((resolve) => socket.addEventListener("close", () => resolve()));
    await admin("/runners/" + keyId, "DELETE");
    await closed;
  } finally {
    socket.close();
  }
});
test("overlapping voices stay intact and cut boundaries map to the correct side", () => {
  const input = (id: string, at: number) => ({
    track: {
      person: { id, name: "Name " + id },
      file: id,
      parts: [
        { at, from: 0, length: 1 },
        { at: at + 10, from: 1, length: 1 },
      ],
    },
    words: [
      { type: "word", start: 0, end: 1, text: "Hello" },
      { type: "word", start: 1, end: 2, text: "こんにちは" },
    ],
  });
  const result = mergeTracks([input("2", 0.5), input("1", 0)]);
  expect(result.speaker_names).toEqual({ "1": "Name 1", "2": "Name 2" });
  expect(result.segments.map((s) => [s.idx, s.speaker, s.start, s.end])).toEqual([
    [0, "1", 0, 1],
    [1, "2", 0.5, 1.5],
    [2, "1", 10, 11],
    [3, "2", 10.5, 11.5],
  ]);
});

test("signed Discord commands are restricted to the linked channel, project and owner", async () => {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const hex = (value: ArrayBuffer) =>
    Array.from(new Uint8Array(value), (v) => v.toString(16).padStart(2, "0")).join("");
  const configured = {
    ...server,
    DISCORD_PUBLIC_KEY: hex(await crypto.subtle.exportKey("raw", pair.publicKey)),
    DISCORD_TOKEN: "private",
  };
  const guild = "111111111111111111",
    channel = "222222222222222222",
    destination = "333333333333333333";
  async function command(name: string, where = channel, forged = false) {
    const body = JSON.stringify({ type: 2, data: { name }, channel_id: where, guild_id: guild });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sig = hex(
      await crypto.subtle.sign("Ed25519", pair.privateKey, new TextEncoder().encode(timestamp + body)),
    );
    return app.request(
      "https://mimi.test/p/discord",
      {
        method: "POST",
        body,
        headers: {
          "x-signature-timestamp": timestamp,
          "x-signature-ed25519": forged ? "0".repeat(128) : sig,
        },
      },
      configured,
    );
  }
  expect((await command("record", channel, true)).status).toBe(401);
  expect(await (await command("record")).text()).toContain("not linked");
  const project = await (await admin("/folders", "POST", { name: "Discord" })).json<{ id: string }>();
  expect(
    (await admin("/discord", "POST", { guild, channel, destination, folder: project.id, locale: "ja" }))
      .status,
  ).toBe(204);
  const { secret } = await key(),
    client = runner(secret, "discord");
  const socket = (await client("/connect", undefined, { upgrade: "websocket" })).webSocket!;
  socket.accept();
  try {
    const replies = await Promise.all([command("record"), command("record")]);
    expect((await Promise.all(replies.map((r) => r.text()))).join("")).toContain("録音中");
    const jobs = await env.DB.prepare(
      "SELECT j.id,j.owner,m.owner_id,m.folder_id FROM jobs j JOIN meetings m ON m.id=j.meeting WHERE j.service='discord'",
    ).all();
    expect(jobs.results).toHaveLength(1);
    expect(jobs.results[0]).toMatchObject({ folder_id: project.id, owner_id: jobs.results[0]!.owner });
    const job = await (await client("/claim", { services: ["discord"] })).json<Job>();
    expect(job.call).toMatchObject({ guild, channel });
    expect((await member("/bots/" + job.id + "/stop", "POST")).status).toBe(404);
    expect(await (await command("stop")).text()).toContain("停止");
    expect(
      await (await client("/jobs/" + job.id + "/renew", { attempt: 1, phase: "recording" })).json(),
    ).toEqual({ stop: true, lost: false });
    await env.DB.prepare("UPDATE meetings SET summary=? WHERE id=?")
      .bind(
        JSON.stringify({
          title: "Review",
          sections: [
            { heading: "議事録", blocks: [{ kind: "text", text: "田中 @everyone", segment: null }] },
          ],
        }),
        job.id,
      )
      .run();
    const posted: { url: string; body: Record<string, unknown> }[] = [];
    const send = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      posted.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return Response.json({ id: "thread" });
    });
    try {
      await postMinutes(configured, job.id);
      expect(posted[0]?.url).toBe("https://discord.com/api/v10/channels/" + destination + "/threads");
      expect(posted[1]?.url).toBe("https://discord.com/api/v10/channels/thread/messages");
      expect(posted[1]?.body).toMatchObject({
        content: expect.stringContaining("田中"),
        allowed_mentions: { parse: [] },
      });
      await env.DB.prepare("DELETE FROM discord_links WHERE channel=?").bind(channel).run();
      await postMinutes(configured, job.id);
      expect(posted).toHaveLength(2);
    } finally {
      send.mockRestore();
    }
  } finally {
    socket.close();
  }
});

test("the workflow uses separate speaker files and preserves account names", async () => {
  const { secret } = await key(),
    client = runner(secret, "mix");
  const socket = (await client("/connect", undefined, { upgrade: "websocket" })).webSocket!;
  socket.accept();
  try {
    const { id } = await (await admin("/bots", "POST", { seconds: 10 })).json<{ id: string }>();
    const job = await (await client("/claim", { services: ["test"] })).json<Job>();
    expect(job.meeting).toBe(id);
    const pcm = new Uint8Array([1, 2]);
    await client("/jobs/" + id + "/1/123/0", pcm, {
      "x-at": "1000",
      "x-name": "Alice",
      "content-length": "2",
    });
    await client("/jobs/" + id + "/1/234/0", pcm, { "x-at": "1100", "x-name": "Bob", "content-length": "2" });
    expect((await client("/jobs/" + id + "/end", { attempt: 1 })).status).toBe(204);
    const finish = await (await client("/claim", { services: ["finish"] })).json<Job>();
    const path = "/jobs/" + finish.id;
    for (const file of ["123", "234", "playback"])
      expect(
        (await client(path + "/output/" + file + ".mp3?attempt=1", pcm, { "content-length": "2" })).status,
      ).toBe(204);
    const tracks = ["Alice", "Bob"].map((name, i) => ({
      file: (i ? "234" : "123") + ".mp3",
      person: { name, id: i ? "234" : "123" },
      parts: [{ at: i, from: 0, length: 12 }],
    }));
    expect((await client(path + "/end", { attempt: 1, tracks })).status).toBe(204);
    await vi.waitFor(
      async () => {
        const m = await (await admin("/meetings/" + id)).json<import("../shared/meetings").Meeting>();
        expect(m.status).toBe("ready");
        expect(m.speakers).toEqual({ "123": "Alice", "234": "Bob" });
        expect(m.duration).toBe(13);
        expect(m.summary).toBeTruthy();
      },
      { timeout: 6000 },
    );
    expect(new Uint8Array(await (await admin("/meetings/" + id + "/audio")).arrayBuffer())).toEqual(pcm);
  } finally {
    socket.close();
  }
}, 10000);

test("late sound invalidates a partial mix without creating another meeting", async () => {
  const { secret } = await key(),
    client = runner(secret, "offline");
  const socket = (await client("/connect", undefined, { upgrade: "websocket" })).webSocket!;
  socket.accept();
  try {
    const { id } = await (await admin("/bots", "POST", { seconds: 1 })).json<{ id: string }>();
    const j = await (await client("/claim", { services: ["test"] })).json<Job>();
    expect(j.id).toBe(id);
    expect((await admin("/meetings/" + id, "DELETE")).status).toBe(409);
    const load = await (await client("/load")).json();
    expect(load).toContainEqual({ service: "test", running: 1, waiting: 0, free: 0 });
    const put = (n: number) =>
      client("/jobs/" + id + "/1/mixed/" + n, new Uint8Array([0, 1]), {
        "content-length": "2",
        "x-at": String(1000 + n * 10000),
      });
    await put(1);
    await env.DB.prepare("UPDATE jobs SET state='done',lease=0 WHERE id=?").bind(id).run();
    const finisher = await (await client("/claim", { services: ["finish"] })).json<Job>();
    expect(finisher.meeting).toBe(id);
    expect((await put(2)).status).toBe(204);
    const reply = await client("/jobs/" + finisher.id + "/renew", {
      attempt: finisher.attempt,
      phase: "finishing",
    });
    expect(await reply.json()).toMatchObject({ lost: true });
    expect(await env.DB.prepare("SELECT count(*) AS n FROM jobs WHERE meeting=?").bind(id).first("n")).toBe(
      2,
    );
  } finally {
    socket.close();
  }
});

test("Google session pairs one same-origin admin with the selected runner", async () => {
  const { id, secret } = await key();
  const ws = (await runner(secret)("/connect", undefined, { upgrade: "websocket" })).webSocket!;
  ws.accept();
  const path = "/runners/" + id + "/local/google",
    headers = { origin: "https://mimi.test", upgrade: "websocket" };
  const receive = (socket: WebSocket) =>
    new Promise<string>((resolve) =>
      socket.addEventListener("message", (e) => resolve(String(e.data)), { once: true }),
    );
  try {
    expect((await member(path, "GET", undefined, headers)).status).toBe(403);
    expect(
      (await admin(path, "GET", undefined, { ...headers, origin: "https://elsewhere.test" })).status,
    ).toBe(403);
    ws.send("status:expired");
    await vi.waitFor(async () =>
      expect(await (await member("/runners/meet")).json()).toEqual({ status: "signin" }),
    );
    const opening = receive(ws);
    const response = await admin(path, "GET", undefined, headers);
    expect(response.status).toBe(101);
    const viewer = response.webSocket!;
    viewer.accept();
    const prefix = (await opening).slice(0, -4);
    expect(prefix).toMatch(/^google:[a-f0-9-]{36}:$/);
    expect((await admin(path, "GET", undefined, headers)).status).toBe(409);
    const command = receive(ws);
    viewer.send('{"action":"login"}');
    expect(await command).toBe(prefix + '{"action":"login"}');
    const frame = receive(viewer);
    ws.send(prefix + "frame:sample");
    expect(await frame).toBe("frame:sample");
    const stop = receive(ws);
    viewer.close();
    expect(await stop).toBe(prefix + "close");
  } finally {
    ws.close();
    await admin("/runners/" + id, "DELETE");
  }
});
