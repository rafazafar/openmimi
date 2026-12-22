import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, test, vi } from "vitest";
import { type Meeting, PART_SIZE, type MeetingListItem, type UploadedPart } from "../shared/types";

let cookie = "";
const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
  exports.default.fetch(new Request(`https://mimi.test/api${path}`, {
    method, headers: { cookie, "x-requested-with": "test", ...headers },
    body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
  } as RequestInit));
const login = (password: string, ip = "1.1.1.1") => call("/login", "POST", { password }, { "cf-connecting-ip": ip });

async function upload(content: Uint8Array | string, extra: Record<string, unknown> = {}) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const made = await call("/meetings", "POST", { filename: "weekly.mp3", contentType: "audio/mpeg", size: bytes.length, language: "ja+en", ...extra });
  expect(made.status).toBe(201);
  const { id } = (await made.json()) as { id: string }, parts: UploadedPart[] = [];
  for (let i = 0; i * PART_SIZE < bytes.length; i++) {
    const part = bytes.slice(i * PART_SIZE, (i + 1) * PART_SIZE);
    parts.push(await (await call(`/meetings/${id}/parts/${i + 1}`, "PUT", part, { "content-length": String(part.length) })).json());
  }
  return { id, done: await call(`/meetings/${id}/complete`, "POST", { parts }) };
}
const get = async (id: string) => (await (await call(`/meetings/${id}`)).json()) as Meeting;
const settled = (id: string) => vi.waitFor(async () => { const m = await get(id); expect(["ready", "failed"]).toContain(m.status); return m; }, { timeout: 8000, interval: 50 });

beforeAll(async () => {
  const res = await login("correct horse");
  expect(res.status).toBe(204);
  expect(res.headers.get("set-cookie")).toMatch(/HttpOnly.*Secure.*SameSite=Strict/);
  cookie = res.headers.get("set-cookie")!.split(";")[0]!;
});

test("nothing is readable without the password", async () => {
  const good = cookie;
  for (const c of ["", "openmimi=9999999999999", good.slice(0, -6) + "AAAAA%3D"]) {
    cookie = c;
    expect((await call("/meetings")).status).toBe(401);
    expect((await call("/meetings/x/audio")).status).toBe(401);
    expect((await call("/meetings/x", "DELETE")).status).toBe(401);
  }
  cookie = good;
});
test("password guessing is slowed down", async () => {
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await login("wrong", "2.2.2.2")).status);
  expect(codes[0]).toBe(401);
  expect(codes.at(-1)).toBe(429);
});

test("an uploaded recording becomes a transcript and a summary, and can be corrected", async () => {
  const { id, done } = await upload("some audio");
  expect(done.status).toBe(202);
  expect((await call(`/meetings/${id}/complete`, "POST", { parts: [] })).status).toBe(202);
  let m = await settled(id);
  expect(m).toMatchObject({ status: "ready", error: null, duration: 12.5, name: "リリース会議", speakers: { speaker_1: "Emma" } });
  expect(m.segments.map((s) => s.text)).toEqual(["リリースは金曜日です。", "Sounds good.", "ja/en/10"]);
  expect(m.summary!.overview).toContain("[1] Emma: Sounds good.");
  expect(m.summary!.actions[0]!.segment).toBe(2);

  await call(`/meetings/${id}`, "PATCH", { title: "週次" });
  await call(`/meetings/${id}/speakers/speaker_0`, "PUT", { name: "佐藤" });
  await call(`/meetings/${id}/speakers/speaker_0`, "PUT", { name: "鈴木" });
  await call(`/meetings/${id}/segments/1`, "PATCH", { text: "Sounds great." });
  expect((await call(`/meetings/${id}/speakers/nobody`, "PUT", { name: "x" })).status).toBe(404);
  m = await get(id);
  expect([m.name, m.speakers.speaker_0, m.segments[1]!.text]).toEqual(["週次", "鈴木", "Sounds great."]);

  expect((await call(`/meetings/${id}/summarize`, "POST")).status).toBe(202);
  m = await settled(id);
  expect(m.summary!.overview).toContain("鈴木: リリース");
  expect(m.segments[1]!.text).toBe("Sounds great.");
  expect(m.name).toBe("週次");
});

test("search finds words inside transcripts and treats % as a plain character", async () => {
  const { id } = await upload("find me", { filename: "100%.mp3" });
  await settled(id);
  await call(`/meetings/${id}/segments/0`, "PATCH", { text: "来年度の予算についてはRoadmapと合わせて次回の定例で決めます" });
  const find = async (q: string) => (await (await call(`/meetings?q=${encodeURIComponent(q)}`)).json()) as MeetingListItem[];
  expect((await find("予算")).map((r) => [r.id, r.match])).toEqual([[id, "来年度の予算についてはRoadmapと合わせて次回の定例で決めます"]]);
  expect(await find("予算についてはroadmapと合わせて次回の定例で決めます")).toHaveLength(1);
  expect(await find("%%")).toEqual([]);
});

test("a large recording uploads in parts and streams back by range", async () => {
  const bytes = new Uint8Array(PART_SIZE + 1000).map((_, i) => i % 251), { id, done } = await upload(bytes);
  expect(done.status).toBe(202);
  const res = await call(`/meetings/${id}/audio`, "GET", undefined, { range: `bytes=${PART_SIZE - 2}-${PART_SIZE + 1}` });
  expect([res.status, res.headers.get("content-range"), res.headers.get("content-type")]).toEqual([206, `bytes ${PART_SIZE - 2}-${PART_SIZE + 1}/${bytes.length}`, "audio/mpeg"]);
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(PART_SIZE - 2, PART_SIZE + 2));
  const tail = await call(`/meetings/${id}/audio`, "GET", undefined, { range: "bytes=-3" });
  expect(tail.headers.get("content-range")).toBe(`bytes ${bytes.length - 3}-${bytes.length - 1}/${bytes.length}`);
  await tail.arrayBuffer();
  expect((await call(`/meetings/${id}/audio`, "GET", undefined, { range: `bytes=${bytes.length}-` })).status).toBe(416);
  await settled(id);
});

test("failures say why and can be retried", async () => {
  const bad = await settled((await upload("REJECT")).id);
  expect([bad.status, bad.error]).toEqual(["failed", "ElevenLabs returned 400: Unsupported audio"]);
  const silent = await settled((await upload("SILENT")).id);
  expect(silent.error).toBe("No speech was found in this recording.");
  expect((await call(`/meetings/${silent.id}/transcribe`, "POST", { language: "auto" })).status).toBe(202);
  expect((await settled(silent.id)).language).toBe("auto");
});
test("a failed summary keeps the transcript", async () => {
  const m = await settled((await upload("a".repeat(400000))).id);
  expect(m).toMatchObject({ status: "ready", summary: null, error: "Summary failed. OpenAI returned 401: Bad key" });
  expect(m.segments).toHaveLength(3);
});

test("rejects files that are not media, and uploads that do not add up", async () => {
  const make = (b: Record<string, unknown>) => call("/meetings", "POST", { filename: "a.mp3", contentType: "", size: 5, language: "ja", ...b });
  expect((await make({ filename: "page.html", contentType: "text/html" })).status).toBe(400);
  expect((await make({ size: 0 })).status).toBe(400);
  expect((await make({ language: "xx" })).status).toBe(400);
  const { id } = (await (await make({ size: 9 })).json()) as { id: string };
  const part = await (await call(`/meetings/${id}/parts/1`, "PUT", new Uint8Array(5), { "content-length": "5" })).json();
  expect((await call(`/meetings/${id}/complete`, "POST", { parts: [part] })).status).toBe(400);
  expect((await get(id)).status).toBe("uploading");
});

test("deleting removes the recording and everything about it", async () => {
  const { id } = await upload("bye");
  await settled(id);
  expect((await call(`/meetings/${id}`, "DELETE")).status).toBe(204);
  expect((await call(`/meetings/${id}`)).status).toBe(404);
  expect((await env.FILES.list({ prefix: id })).objects).toEqual([]);
  expect(await env.DB.prepare("SELECT count(*) n FROM segments WHERE meeting_id = ?").bind(id).first("n")).toBe(0);
});
