import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { PublicLink } from "../shared/types";
import app from "../worker/index";
import { access, idOf, person, serveKeys, type Someone } from "./people";

beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());
const ann = person("ann@example.com"), bob = person("bob@example.com");
beforeEach(async () => { await ann("/workspace", "PATCH", { publicLinks: true }); });

async function record(owner: Someone | null, more: { everyone?: number; text?: string } = {}) {
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO meetings (id, filename, title, language, status, content_type, size, created_at, owner_id, everyone) VALUES (?, 'talk.mp3', 'Plans <b>', 'en', 'ready', 'audio/mpeg', 5, ?, ?, ?)").bind(id, Date.now(), owner && (await idOf(owner)), more.everyone ?? 2),
    env.DB.prepare("INSERT INTO segments VALUES (?, 0, 'speaker_0', 0, 1, ?)").bind(id, more.text ?? "<script>alert(1)</script>"),
  ]);
  await env.FILES.put(`${id}/audio`, "sound");
  return id;
}
/** A stranger, without any sign-in. */
const visit = (path: string, headers: Record<string, string> = {}) => app.request(`https://mimi.test${path}`, { headers }, access);
const share = async (who: Someone, id: string, body: object = { media: false, days: 7 }) => (await (await who(`/meetings/${id}/public`, "PUT", body)).json()) as PublicLink;

test("a stranger with the link sees the record, and nothing else opens", async () => {
  const id = await record(ann), link = await share(ann, id), page = await visit(link.path), text = await page.text();
  expect(page.status).toBe(200);
  expect(text).toContain("Plans &lt;b&gt;");
  expect(text).toContain("&lt;script&gt;alert(1)");
  expect(text).not.toContain("<script>alert");
  expect(text).not.toContain("ann@example.com");
  expect([page.headers.get("x-robots-tag"), page.headers.get("cache-control"), page.headers.get("referrer-policy")]).toEqual(["noindex, nofollow", "private, no-store", "no-referrer"]);
  expect((await visit(`${link.path}/media`)).status).toBe(404);
  expect((await visit(`/p/${id}`)).status).toBe(404);
  expect((await visit(`/api/meetings/${id}`)).status).toBe(401);
});
test("the recording plays only when it was included, and changing that keeps address and expiry", async () => {
  const id = await record(ann), first = await share(ann, id), then = await share(ann, id, { media: true });
  expect(then).toEqual({ ...first, media: true });
  const part = await visit(`${then.path}/media`, { range: "bytes=1-2" });
  expect([part.status, await part.text()]).toEqual([206, "ou"]);
  expect((await share(ann, id, { media: true, days: null })).expiresAt).toBe(null);
});
test("a link stops working when it is removed, expires, or the record or the feature is gone", async () => {
  const id = await record(ann), { path } = await share(ann, id), opens = async () => (await visit(path)).status;
  expect(await opens()).toBe(200);
  await env.DB.prepare("UPDATE public_links SET expires_at = 1 WHERE meeting_id = ?").bind(id).run();
  expect(await opens()).toBe(404);
  await share(ann, id);
  await ann("/workspace", "PATCH", { publicLinks: false });
  expect(await opens()).toBe(404);
  expect((await ann(`/meetings/${id}/public`, "PUT", { media: false, days: 7 })).status).toBe(403);
  await ann("/workspace", "PATCH", { publicLinks: true });
  expect(await opens()).toBe(200);
  await ann(`/meetings/${id}`, "DELETE");
  expect(await opens()).toBe(404);
  await ann(`/trash/${id}/restore`, "POST");
  await ann(`/meetings/${id}/public`, "DELETE");
  expect(await opens()).toBe(404);
});
test("only the owner can make a record public", async () => {
  const mine = await record(ann), hidden = await record(ann, { everyone: 0 }), old = await record(null), body = { media: false, days: 7 };
  for (const method of ["GET", "PUT", "DELETE"]) expect((await bob(`/meetings/${mine}/public`, method, method === "PUT" ? body : undefined)).status).toBe(403);
  expect((await bob(`/meetings/${hidden}/public`, "PUT", body)).status).toBe(404);
  expect((await bob(`/meetings/${old}/public`, "PUT", body)).status).toBe(200);
  expect((await ann(`/meetings/${mine}/public`, "PUT", { media: false, days: 5 })).status).toBe(400);
});
