import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { mailReady } from "../worker/mail";
import { access, idOf, person, serveKeys } from "./people";

type Sent = { to: string[]; subject: string; html: string; text: string };
const sent: Sent[] = [], keys: string[] = [];
beforeAll(() => {
  serveKeys();
  const others = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url !== "https://api.resend.com/emails") return others(url, init);
    sent.push(JSON.parse(init!.body as string) as Sent); keys.push(new Headers(init!.headers).get("idempotency-key")!);
    return Response.json({ id: "1" });
  });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => { sent.length = keys.length = 0; });

const server = { ...access, RESEND_API_KEY: "re_test", EMAIL_FROM: "Mimi <mimi@example.com>", APP_URL: "https://mimi.test/" };
const ann = person("ann@example.com", server), bob = person("bob@example.com", server), cat = person("cat@example.com", server);
async function record(everyone = 2) {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO meetings (id, filename, title, language, status, content_type, size, created_at, owner_id, everyone, run_id) VALUES (?1, 'talk.mp3', 'Q&A <1>', 'en', 'ready', 'audio/mpeg', 1, 1, ?2, ?3, ?1)").bind(id, await idOf(ann), everyone).run();
  return id;
}
const got = (n: number) => vi.waitFor(() => { expect(sent).toHaveLength(n); return sent.map((m) => m.to[0]).sort(); });
const quiet = async () => { await new Promise((r) => setTimeout(r, 100)); expect(sent).toHaveLength(0); };

test("sharing by name tells that person once, in their language", async () => {
  const id = await record(0), b = await idOf(bob);
  await bob("/me", "PATCH", { mailLanguage: "ja" });
  await ann(`/meetings/${id}/sharing/${b}`, "PUT", { level: 1 });
  expect(await got(1)).toEqual(["bob@example.com"]);
  expect(sent[0]!.subject).toBe("Annさんが「Q&A <1>」を共有しました");
  expect(sent[0]!.html).toContain("Q&amp;A &lt;1&gt;");
  expect(sent[0]!.text).toContain(`https://mimi.test/m/${id}`);
  sent.length = 0;
  await ann(`/meetings/${id}/sharing/${b}`, "PUT", { level: 2 });
  await quiet();
});
test("comments reach the owner and the thread, but not the writer or people who lost access", async () => {
  const id = await record(), c = await idOf(cat), say = async (who: typeof ann, text: string, parentId?: string) => ((await (await who(`/meetings/${id}/comments`, "POST", { text, parentId })).json()) as { id: string }).id;
  const first = await say(bob, "Why?");
  expect(await got(1)).toEqual(["ann@example.com"]);
  await say(cat, "Good question", first);
  expect((await got(3)).slice().sort()).toEqual(["ann@example.com", "ann@example.com", "bob@example.com"]);
  await env.DB.prepare("UPDATE meetings SET everyone = 0 WHERE id = ?").bind(id).run();
  await env.DB.prepare("INSERT INTO grants (user_id, meeting_id, level, created_at) VALUES (?, ?, 1, 1)").bind(c, id).run();
  sent.length = 0;
  await say(ann, "Because", first);
  expect(await got(1)).toEqual(["cat@example.com"]);
});
test("a finished recording is announced to its owner, unless they turned that off", async () => {
  const id = await record();
  await mailReady(server, id, id);
  expect(sent.map((m) => [m.to[0], m.subject])).toEqual([["ann@example.com", "Ready: Q&A <1>"]]);
  expect(keys[0]).toBe(`ready/${id}/${await idOf(ann)}`);
  sent.length = 0;
  await mailReady(server, id, "an older run");
  await ann("/me", "PATCH", { mailReady: false });
  await mailReady(server, id, id);
  await ann("/me", "PATCH", { mailReady: null });
  await mailReady(access, id, id);
  expect(sent).toHaveLength(0);
});
