import { meetingRow } from "./factories/meeting";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { type BookmarkKind, findQuote, mergeLines } from "../shared/notes";
import type { Meeting } from "../shared/meetings";
import { settleHighlights } from "../worker/notes";
import { idOf, person, serveKeys } from "./people";

beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());
const ann = person("ann@example.com"),
  bob = person("bob@example.com");
let n = 0;
async function record(lines: [speaker: string, text: string][], everyone = 1) {
  const id = `notes-${n++}`;
  await meetingRow(id, { ownerId: await idOf(ann), everyone, createdAt: 1 }).run();
  await env.DB.prepare(
    "INSERT INTO segments SELECT ?1, key, value->>0, key * 10, key * 10 + 8, value->>1 FROM json_each(?2)",
  )
    .bind(id, JSON.stringify(lines))
    .run();
  return id;
}
const get = async (id: string, who = ann) => (await (await who(`/meetings/${id}`)).json()) as Meeting;
const texts = (m: Meeting) => m.segments.map((s) => `${s.idx} ${s.text}`);

test("replacing changes only lines that still read the same", async () => {
  const id = await record([
    ["a", "The Cloud flare launch"],
    ["b", "Cloud flare again"],
  ]);
  await ann(`/meetings/${id}/segments/1`, "PATCH", { text: "Changed meanwhile" });
  const r = await ann(`/meetings/${id}/lines`, "PUT", {
    lines: [
      { idx: 0, was: "The Cloud flare launch", text: "The Cloudflare launch" },
      { idx: 1, was: "Cloud flare again", text: "Cloudflare again" },
    ],
  });
  expect(await r.json()).toEqual({ changed: 1 });
  expect(texts(await get(id))).toEqual(["0 The Cloudflare launch", "1 Changed meanwhile"]);
  expect(
    (await ann(`/meetings/${id}/lines`, "PUT", { lines: [{ idx: 0, was: "x", text: " " }] })).status,
  ).toBe(400);
  expect((await bob(`/meetings/${id}/lines`, "PUT", { lines: [] })).status).toBe(403);
});
test("merging keeps highlights on their words", async () => {
  const id = await record([
    ["a", "One two."],
    ["a", "Three four."],
    ["b", "五つ。"],
    ["b", "六つ。"],
    ["a", "Seven."],
  ]);
  await ann(`/meetings/${id}/highlights`, "POST", {
    color: "green",
    parts: [
      { idx: 1, start: 6, quote: "four" },
      { idx: 3, start: 0, quote: "六つ" },
    ],
  });
  expect(await (await ann(`/meetings/${id}/merge`, "POST", {})).json()).toEqual({ merged: 2 });
  let m = await get(id);
  expect(texts(m)).toEqual(["0 One two. Three four.", "2 五つ。六つ。", "4 Seven."]);
  expect(m.segments[0]!.end).toBe(18);
  const words = () =>
    m.notes.highlights.map((h) =>
      m.segments.find((s) => s.idx === h.idx)!.text.slice(h.start, h.start + h.quote.length),
    );
  expect(words()).toEqual(["four", "六つ"]);
  await ann(`/meetings/${id}/merge`, "POST", { idx: 2 });
  m = await get(id);
  expect(texts(m)).toEqual(["0 One two. Three four.五つ。六つ。", "4 Seven."]);
  expect(words()).toEqual(["four", "六つ"]);
  expect((await ann(`/meetings/${id}/merge`, "POST", { idx: 0 })).status).toBe(400);
});
test("highlights follow edits and disappear with their words", async () => {
  const id = await record([["a", "ship on Friday or on Monday"]]);
  await ann(`/meetings/${id}/highlights`, "POST", {
    color: "yellow",
    parts: [{ idx: 0, start: 18, quote: "on" }],
  });
  await ann(`/meetings/${id}/highlights`, "POST", {
    color: "red",
    parts: [{ idx: 0, start: 8, quote: "Friday" }],
  });
  await ann(`/meetings/${id}/segments/0`, "PATCH", { text: "We ship on Tuesday or on Monday" });
  expect((await get(id)).notes.highlights).toMatchObject([{ quote: "on", start: 22, color: "yellow" }]);
  // Another on top of it takes its place.
  await ann(`/meetings/${id}/highlights`, "POST", {
    color: "blue",
    parts: [{ idx: 0, start: 19, quote: "or on Monday" }],
  });
  const { highlights } = (await get(id)).notes;
  expect(highlights.map((h) => h.quote)).toEqual(["or on Monday"]);
  await ann(`/meetings/${id}/highlights/${highlights[0]!.id}`, "PATCH", { color: "purple" });
  expect((await get(id)).notes.highlights[0]!.color).toBe("purple");
  expect(
    (
      await ann(`/meetings/${id}/highlights`, "POST", {
        color: "red",
        parts: [{ idx: 0, start: 0, quote: "gone" }],
      })
    ).status,
  ).toBe(409);
  // New lines from another transcription: the moment decides.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM segments WHERE meeting_id = ?").bind(id),
    env.DB.prepare(
      "INSERT INTO segments VALUES (?1, 0, 'a', 0, 4, 'We ship on Tuesday'), (?1, 1, 'a', 4, 8, 'or on Monday.')",
    ).bind(id),
  ]);
  await settleHighlights(env.DB, id, true);
  expect((await get(id)).notes.highlights).toMatchObject([{ idx: 1, start: 0 }]);
  expect(findQuote("aXbXc", "X", 4)).toBe(3);
});
test("bookmarks have built-in and custom kinds", async () => {
  const id = await record([["a", "Hello"]]);
  const { id: kind } = (await (
    await ann("/bookmarks", "POST", { name: "Quote", color: "purple" })
  ).json()) as { id: string };
  await ann(`/meetings/${id}/bookmarks`, "POST", { kind, at: 7.5 });
  await ann(`/meetings/${id}/bookmarks`, "POST", { kind: "todo", at: 2, note: "call back" });
  let list = (await get(id)).notes.bookmarks;
  expect(list).toMatchObject([
    { kind: "todo", at: 2, note: "call back" },
    { kind, at: 7.5, note: "" },
  ]);
  await ann(`/meetings/${id}/bookmarks/${list[1]!.id}`, "PATCH", { note: "nice" });
  await ann(`/bookmarks/${kind}`, "PUT", { name: "Best quote", color: "green" });
  expect((await (await bob("/bookmarks")).json()) as BookmarkKind[]).toEqual([
    { id: kind, name: "Best quote", color: "green" },
  ]);
  await ann(`/bookmarks/${kind}`, "DELETE");
  list = (await get(id)).notes.bookmarks;
  expect(list[1]).toMatchObject({ kind: "key", note: "nice" });
  expect((await ann(`/meetings/${id}/bookmarks`, "POST", { kind, at: 1 })).status).toBe(404);
  expect((await bob(`/meetings/${id}/bookmarks`, "POST", { kind: "key", at: 1 })).status).toBe(403);
  await ann(`/meetings/${id}/bookmarks/${list[0]!.id}`, "DELETE");
  expect((await get(id)).notes.bookmarks.length).toBe(1);
});
test("people who can view may comment, and only change their own words", async () => {
  const id = await record([["a", "Hello"]]),
    post = async (who: typeof ann, body: unknown) =>
      ((await (await who(`/meetings/${id}/comments`, "POST", body)).json()) as { id: string }).id;
  const root = await post(bob, { text: "Really?", at: 3, quote: "Hello" }),
    reply = await post(ann, { text: "Yes", parentId: root }),
    deeper = await post(bob, { text: "OK", parentId: reply });
  const list = (await get(id, bob)).notes.comments;
  expect(list.map((c) => [c.text, c.parentId, c.at])).toEqual([
    ["Really?", null, 3],
    ["Yes", root, 3],
    ["OK", root, 3],
  ]);
  expect(list[0]).toMatchObject({ userId: await idOf(bob), quote: "Hello", edited: false });
  expect((await ann(`/meetings/${id}/comments/${root}`, "PATCH", { text: "forged" })).status).toBe(404);
  expect((await bob(`/meetings/${id}/comments/${reply}`, "DELETE")).status).toBe(404);
  expect((await bob(`/meetings/${id}/comments/${deeper}`, "PATCH", { text: "Okay" })).status).toBe(204);
  // Whoever can edit the record may tidy up, and a thread goes with its first comment.
  expect((await ann(`/meetings/${id}/comments/${root}`, "DELETE")).status).toBe(204);
  expect((await get(id)).notes.comments).toEqual([]);
  const hidden = await record([["a", "Hello"]], 0);
  expect((await bob(`/meetings/${hidden}/comments`, "POST", { text: "hi" })).status).toBe(404);
});
test("attachments can only be downloaded, except safe pictures", async () => {
  const id = await record([["a", "Hello"]]),
    send = (name: string) =>
      ann(
        `/meetings/${id}/attachments?name=${encodeURIComponent(name)}`,
        "POST",
        new TextEncoder().encode("<script>"),
      );
  expect((await send("計画 (最終).png")).status).toBe(201);
  const [a] = (await get(id)).notes.attachments;
  expect(a).toMatchObject({ name: "計画 (最終).png", type: "image/png", size: 8 });
  const file = await bob(`/meetings/${id}/attachments/${a!.id}`);
  expect([file.headers.get("content-type"), new TextDecoder().decode(await file.arrayBuffer())]).toEqual([
    "application/octet-stream",
    "<script>",
  ]);
  expect(file.headers.get("content-disposition")).toBe(
    "attachment; filename*=UTF-8''%E8%A8%88%E7%94%BB%20%28%E6%9C%80%E7%B5%82%29.png",
  );
  expect((await bob(`/meetings/${id}/attachments/${a!.id}?show`)).headers.get("content-disposition")).toMatch(
    /^inline/,
  );
  await env.DB.prepare("UPDATE attachments SET type = 'text/html' WHERE id = ?").bind(a!.id).run();
  expect((await bob(`/meetings/${id}/attachments/${a!.id}?show`)).headers.get("content-type")).toBe(
    "application/octet-stream",
  );
  expect((await bob(`/meetings/${id}/attachments/${a!.id}`, "DELETE")).status).toBe(403);
  await ann(`/meetings/${id}/attachments/${a!.id}`, "DELETE");
  expect(await env.FILES.get(`${id}/files/${a!.id}`)).toBeNull();
});
test("only neighbouring lines by one speaker are merged", () => {
  const s = (idx: number, speaker: string, text: string) => ({
    idx,
    speaker,
    start: idx,
    end: idx + 1,
    text,
  });
  const { lines, moved } = mergeLines(
    [s(0, "a", "Hi"), s(1, "b", "Yo"), s(2, "a", "So"), s(4, "a", "then")],
    (x, y) => x.speaker === y.speaker,
  );
  expect(lines.map((l) => l.text)).toEqual(["Hi", "Yo", "So then"]);
  expect(moved).toEqual([{ idx: 4, into: 2, by: 3 }]);
});
