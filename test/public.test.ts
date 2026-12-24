import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { LinkChange, PublicLink, SharedRecord } from "../shared/sharing";
import type { Meeting, MeetingListItem } from "../shared/meetings";
import app from "../worker/index";
import { access, idOf, person, serveKeys, type Someone } from "./people";

beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());
const ann = person("ann@example.com"),
  bob = person("bob@example.com");
beforeEach(async () => {
  await ann("/workspace", "PATCH", { publicLinks: true });
});

async function record(owner: Someone | null, more: { everyone?: number; text?: string } = {}) {
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO meetings (id, filename, title, language, status, content_type, size, created_at, owner_id, everyone, summary) VALUES (?, 'talk.mp3', 'Plans <b>', 'en', 'ready', 'audio/mpeg', 5, ?, ?, ?, ?)",
    ).bind(
      id,
      Date.now(),
      owner && (await idOf(owner)),
      more.everyone ?? 2,
      JSON.stringify({
        title: "Plans",
        sections: [{ heading: "Decisions", blocks: [{ kind: "bullet", text: "Go", segment: 0 }] }],
      }),
    ),
    env.DB.prepare("INSERT INTO segments VALUES (?, 0, 'speaker_0', 0, 1, ?)").bind(
      id,
      more.text ?? "<script>alert(1)</script>",
    ),
  ]);
  await env.FILES.put(`${id}/audio`, "sound");
  return id;
}
/** A stranger, without any sign-in. */
const visit = (path: string, headers: Record<string, string> = {}) =>
  app.request(`https://mimi.test${path}`, { headers }, access);
const data = async (path: string, headers?: Record<string, string>) =>
  (await (await visit(`${path}/data`, headers)).json()) as Extract<SharedRecord, { locked: false }>;
const put = (who: Someone, id: string, body: LinkChange = {}) => who(`/meetings/${id}/public`, "PUT", body);
const share = async (who: Someone, id: string, body: LinkChange = {}) =>
  (await (await put(who, id, body)).json()) as PublicLink;
const unlock = (path: string, password: string, ip = "9.9.9.9") =>
  app.request(
    `https://mimi.test${path}/unlock`,
    {
      method: "POST",
      headers: { "x-requested-with": "test", "cf-connecting-ip": ip },
      body: JSON.stringify({ password }),
    },
    access,
  );

test("a stranger with the link sees the record, and nothing else opens", async () => {
  const id = await record(ann),
    link = await share(ann, id),
    seen = await visit(`${link.path}/data`),
    got = await data(link.path);
  expect(link).toMatchObject({ transcript: true, notes: true, media: true, expiresAt: null, locked: false });
  expect(got).toMatchObject({
    locked: false,
    name: "Plans <b>",
    stored: true,
    segments: [{ text: "<script>alert(1)</script>" }],
    summary: { sections: [{ heading: "Decisions" }] },
  });
  expect(JSON.stringify(got)).not.toMatch(/ann@example|ownerId|folder/);
  expect([
    seen.headers.get("x-robots-tag"),
    seen.headers.get("cache-control"),
    seen.headers.get("referrer-policy"),
  ]).toEqual(["noindex, nofollow", "private, no-store", "no-referrer"]);
  expect((await visit(`/p/${id}/data`)).status).toBe(404);
  expect((await visit(`/api/meetings/${id}`)).status).toBe(401);
});
test("the page names the record safely, but not when it has a password", async () => {
  const html = {
      ...access,
      ASSETS: {
        fetch: async () =>
          new Response('<html><head><title>OpenMimi</title><link rel="manifest" href="/m"></head></html>'),
      } as unknown as Fetcher,
    },
    page = async (path: string) => app.request(`https://mimi.test${path}`, {}, html);
  const id = await record(ann),
    { path } = await share(ann, id),
    open = await page(path),
    text = await open.text();
  expect(text).toContain("<title>Plans &lt;b&gt;</title>");
  expect(text).not.toContain("manifest");
  expect(open.headers.get("content-security-policy")).toContain("script-src 'self'");
  await share(ann, id, { password: "secret" });
  expect(await (await page(path)).text()).not.toContain("Plans");
  expect((await page("/p/nothing")).status).toBe(404);
});
test("only what the owner chose is sent, and other choices stay as they were", async () => {
  const id = await record(ann),
    first = await share(ann, id, { days: 7 }),
    { path } = first;
  expect(await share(ann, id, { transcript: false })).toEqual({ ...first, transcript: false });
  expect(await data(path)).toMatchObject({
    transcript: false,
    segments: [],
    speakers: {},
    summary: { title: "Plans" },
  });
  expect((await put(ann, id, { notes: false })).status).toBe(400);
  await share(ann, id, { transcript: true });
  await share(ann, id, { notes: false, media: false });
  expect(await data(path)).toMatchObject({
    notes: false,
    summary: null,
    stored: false,
    segments: [{ idx: 0 }],
  });
  expect((await visit(`${path}/media`)).status).toBe(404);
  await share(ann, id, { media: true });
  const part = await visit(`${path}/media`, { range: "bytes=1-2" });
  expect([part.status, new TextDecoder().decode(await part.arrayBuffer())]).toEqual([206, "ou"]);
  expect((await share(ann, id, { days: null })).expiresAt).toBe(null);
  expect((await put(ann, id, { days: 5 })).status).toBe(400);
});
test("a password guards the record and its recording, and changing it shuts out the old one", async () => {
  const id = await record(ann),
    { path, locked } = await share(ann, id, { password: "open sesame" });
  expect(locked).toBe(true);
  expect(await data(path)).toEqual({ locked: true });
  expect((await visit(`${path}/media`)).status).toBe(404);
  expect((await unlock(path, "wrong")).status).toBe(401);
  const ok = await unlock(path, "open sesame"),
    set = ok.headers.get("set-cookie")!,
    cookie = set.split(";")[0]!;
  expect([ok.status, set.includes(`Path=${path}`), set.includes("HttpOnly")]).toEqual([204, true, true]);
  expect((await data(path, { cookie })).name).toBe("Plans <b>");
  expect((await visit(`${path}/media`, { cookie })).status).toBe(200);
  const other = await share(ann, await record(ann), { password: "open sesame" });
  expect(await data(other.path, { cookie })).toEqual({ locked: true });
  expect(
    JSON.stringify(await env.DB.prepare("SELECT * FROM public_links WHERE meeting_id = ?").bind(id).first()),
  ).not.toContain("sesame");
  await share(ann, id, { password: "new" });
  expect(await data(path, { cookie })).toEqual({ locked: true });
  await share(ann, id, { password: null });
  expect((await data(path)).locked).toBe(false);
});
test("guessing a link's password is slowed down", async () => {
  const { path } = await share(ann, await record(ann), { password: "x" }),
    codes: number[] = [];
  for (let i = 0; i < 12; i++) codes.push((await unlock(path, "wrong", "8.8.8.8")).status);
  expect([codes[0], codes.at(-1)]).toEqual([401, 429]);
});
test("a link stops working when it is removed, expires, or the record or the feature is gone", async () => {
  const id = await record(ann),
    { path } = await share(ann, id),
    opens = async () => (await visit(`${path}/data`)).status;
  expect(await opens()).toBe(200);
  await env.DB.prepare("UPDATE public_links SET expires_at = 1 WHERE meeting_id = ?").bind(id).run();
  expect(await opens()).toBe(404);
  await share(ann, id, { days: 7 });
  await ann("/workspace", "PATCH", { publicLinks: false });
  expect(await opens()).toBe(404);
  expect((await put(ann, id)).status).toBe(403);
  await ann("/workspace", "PATCH", { publicLinks: true });
  expect(await opens()).toBe(200);
  await ann(`/meetings/${id}`, "DELETE");
  expect(await opens()).toBe(404);
  await ann(`/trash/${id}/restore`, "POST");
  await ann(`/meetings/${id}/public`, "DELETE");
  expect(await opens()).toBe(404);
});
test("only the owner can make a record public", async () => {
  const mine = await record(ann),
    hidden = await record(ann, { everyone: 0 }),
    old = await record(null);
  for (const method of ["GET", "PUT", "DELETE"])
    expect((await bob(`/meetings/${mine}/public`, method, method === "PUT" ? {} : undefined)).status).toBe(
      403,
    );
  expect((await put(bob, hidden)).status).toBe(404);
  expect((await put(bob, old)).status).toBe(200);
});
test("records are marked as shared while their link works, for everyone who can see them", async () => {
  const id = await record(ann),
    other = await record(ann);
  const marked = async () => {
    const list = (await (await bob("/meetings")).json()) as MeetingListItem[],
      of = (x: string) => list.find((m) => m.id === x)!.isPublic;
    return [of(id), of(other), ((await (await bob(`/meetings/${id}`)).json()) as Meeting).isPublic];
  };
  expect(await marked()).toEqual([false, false, false]);
  await share(ann, id, { days: 7 });
  expect(await marked()).toEqual([true, false, true]);
  await env.DB.prepare("UPDATE public_links SET expires_at = ? WHERE meeting_id = ?")
    .bind(Date.now() - 2000, id)
    .run();
  expect(await marked()).toEqual([false, false, false]);
  await share(ann, id, { days: null });
  await ann("/workspace", "PATCH", { publicLinks: false });
  expect(await marked()).toEqual([false, false, false]);
});
