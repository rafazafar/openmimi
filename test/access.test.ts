import { meetingRow } from "./factories/meeting";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Folder, Sharing } from "../shared/library";
import type { MeetingListItem } from "../shared/meetings";
import type { Person, Session } from "../shared/accounts";
import { idOf, person, serveKeys, type Someone } from "./people";

beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());

const ann = person("Ann.Lee@example.com"),
  bob = person("bob@example.com"),
  cat = person("cat@example.com");
const folder = async (who: Someone, name: string, parentId: string | null = null, hidden = false) =>
  ((await (await who("/folders", "POST", { name, parentId, private: hidden })).json()) as { id: string }).id;
const sees = async (who: Someone, id: string) =>
  ((await (await who("/folders")).json()) as Folder[]).find((f) => f.id === id);
const lists = async (who: Someone, query: string, id: string) =>
  ((await (await who(`/meetings${query}`)).json()) as MeetingListItem[]).some((m) => m.id === id);
/** A finished record, put straight into the database. */
async function record(owner: Someone | null, folderId: string | null = null, everyone = 2) {
  const id = crypto.randomUUID();
  await env.DB.batch([
    meetingRow(id, { ownerId: owner && (await idOf(owner)), everyone, folderId }),
    env.DB.prepare("INSERT INTO segments VALUES (?, 0, 'speaker_0', 0, 1, ?)").bind(id, `words of ${id}`),
  ]);
  return id;
}
const status = async (who: Someone, path: string, method = "GET", body?: unknown) =>
  (await who(path, method, body)).status;

test("everyone gets their own account, whatever way they spell their address", async () => {
  const a = await idOf(ann);
  expect(await idOf(person("ann.lee@EXAMPLE.com"))).toBe(a);
  expect(await idOf(bob)).not.toBe(a);
  await ann("/me", "PATCH", { name: "Ann" });
  const people = (await (await bob("/people")).json()) as Person[];
  expect(people.find((p) => p.id === a)).toEqual({
    id: a,
    name: "Ann",
    email: "ann.lee@example.com",
    picture: null,
  });
  expect(people.find((p) => p.email === "bob@example.com")!.name).toBe("Bob");
});

test("recording pins keep their order, are personal, and can be cleared or reset", async () => {
  const read = async (who: Someone) =>
    ((await (await who("/session")).json()) as Session).me!.settings.recordingPins;
  const save = (recordingPins: unknown) => status(ann, "/me", "PATCH", { recordingPins });
  const actions = ["screen", "mic", "bot", "upload", "url", "recorder", "tab"];
  expect(await save(actions)).toBe(204);
  expect(await read(ann)).toEqual(actions);
  expect(await read(bob)).toBeUndefined();
  for (const invalid of [["tab", "tab"], ["unknown"], [1], "mic", { mic: true }]) {
    expect(await save(invalid)).toBe(400);
  }
  expect(await read(ann)).toEqual(actions);
  expect(await save([])).toBe(204);
  expect(await read(ann)).toEqual([]);
  expect(await save(null)).toBe(204);
  expect(await read(ann)).toBeUndefined();
});

test("old records without an owner stay open to all", async () => {
  const id = await record(null);
  expect(await status(bob, `/meetings/${id}`, "PATCH", { title: "Renamed" })).toBe(204);
  expect(await lists(cat, "", id)).toBe(true);
  expect(await lists(cat, "?view=mine", id)).toBe(false);
});

test("a private record cannot be found, opened, played, changed or deleted by others", async () => {
  const id = await record(ann, null, 0);
  expect(await lists(ann, "", id)).toBe(true);
  expect(await lists(ann, "?view=mine", id)).toBe(true);
  for (const query of ["", "?folder=none", "?view=recent", "?view=shared", `?q=${id}`])
    expect(await lists(bob, query, id)).toBe(false);
  for (const [path, method, body] of [
    ["", "GET"],
    ["/audio", "GET"],
    ["", "PATCH", { title: "x" }],
    ["/segments/0", "PATCH", { text: "x" }],
    ["/speakers/speaker_0", "PUT", { name: "x" }],
    ["/summarize", "POST"],
    ["/transcribe", "POST", { language: "en" }],
    ["/star", "PUT"],
    ["/sharing", "GET"],
    ["/sharing", "PATCH", { everyone: 2 }],
  ] as const)
    expect([path, method, await status(bob, `/meetings/${id}${path}`, method, body)]).toEqual([
      path,
      method,
      404,
    ]);
  await bob(`/meetings/${id}`, "DELETE");
  expect(await status(ann, `/meetings/${id}`)).toBe(200);
  await ann(`/meetings/${id}`, "DELETE");
  expect(await lists(bob, "?view=trash", id)).toBe(false);
  expect(await status(bob, `/trash/${id}/restore`, "POST")).toBe(404);
  expect(await status(bob, `/trash/${id}`, "DELETE")).toBe(404);
  expect(await status(ann, `/trash/${id}/restore`, "POST")).toBe(204);
});

test("someone who was given a look can look, and nothing more", async () => {
  const id = await record(ann, null, 0),
    b = await idOf(bob);
  expect(await status(ann, `/meetings/${id}/sharing/${b}`, "PUT", { level: 1 })).toBe(204);
  expect(await lists(bob, "?view=shared", id)).toBe(true);
  expect(await status(bob, `/meetings/${id}`)).toBe(200);
  expect(await status(bob, `/meetings/${id}/star`, "PUT")).toBe(204);
  for (const [path, method, body] of [
    ["", "PATCH", { title: "x" }],
    ["", "DELETE"],
    ["/segments/0", "PATCH", { text: "x" }],
    [`/sharing/${b}`, "PUT", { level: 2 }],
    ["/sharing", "PATCH", { everyone: 2 }],
  ] as const)
    expect(await status(bob, `/meetings/${id}${path}`, method, body)).toBe(403);
  await ann(`/meetings/${id}/sharing/${b}`, "PUT", { level: 2 });
  expect(await status(bob, `/meetings/${id}`, "PATCH", { title: "Bob's title" })).toBe(204);
  expect(await status(bob, `/meetings/${id}/sharing`, "PATCH", { everyone: 2 })).toBe(403);
  expect(await status(bob, `/meetings/${id}/sharing/${b}`, "PUT", { level: 0 })).toBe(204);
  expect(await status(bob, `/meetings/${id}`)).toBe(404);
});

test("a private folder closes everything in it, and what is shared out of it can still be reached", async () => {
  const top = await folder(ann, "Board", null, true),
    inner = await folder(ann, "Minutes", top),
    id = await record(bob, inner),
    other = await record(ann, inner),
    c = await idOf(cat);
  expect(await sees(cat, top)).toBeUndefined();
  expect(await sees(cat, inner)).toBeUndefined();
  expect(await status(cat, `/meetings?folder=${inner}`)).toBe(404);
  expect(await status(cat, `/meetings/${other}`)).toBe(404);
  expect(await status(bob, `/meetings/${id}`)).toBe(200);
  expect(await status(cat, "/folders", "POST", { name: "x", parentId: inner })).toBe(404);
  expect(await status(cat, `/meetings/${await record(cat)}`, "PATCH", { folderId: inner })).toBe(404);

  await ann(`/folders/${inner}/sharing/${c}`, "PUT", { level: 1 });
  expect(await sees(cat, inner)).toMatchObject({ level: 1, parentId: null, given: true });
  expect(await status(cat, `/meetings/${other}`)).toBe(200);
  expect(await status(cat, `/meetings/${other}`, "PATCH", { title: "x" })).toBe(403);
  expect(await status(cat, `/folders/${inner}`, "DELETE")).toBe(403);
  const s = (await (await ann(`/meetings/${other}/sharing`)).json()) as Sharing;
  expect(s).toMatchObject({ everyone: 2, ceiling: 0, people: [{ id: c, level: 1, inherited: true }] });
});

test("deleting a private folder leaves what was in it just as private", async () => {
  const top = await folder(ann, "Salaries", await folder(ann, "HR"), true),
    sub = await folder(ann, "2026", top),
    id = await record(bob, top),
    b = await idOf(bob);
  await ann(`/folders/${top}/sharing/${b}`, "PUT", { level: 1 });
  await ann(`/folders/${top}`, "DELETE");
  expect(await status(cat, `/meetings/${id}`)).toBe(404);
  expect(await status(ann, `/meetings/${id}`, "PATCH", { title: "Still mine to edit" })).toBe(204);
  expect(await sees(cat, sub)).toBeUndefined();
  expect(await sees(bob, sub)).toMatchObject({ level: 1 });
});

test("only the owner closes a folder, and closing one that has no owner makes it theirs", async () => {
  const id = await folder(ann, "Team");
  expect(await status(bob, `/folders/${id}/sharing`, "PATCH", { everyone: 0 })).toBe(403);
  await env.DB.prepare("UPDATE folders SET owner_id = NULL WHERE id = ?").bind(id).run();
  expect(await status(bob, `/folders/${id}/sharing`, "PATCH", { everyone: 1 })).toBe(204);
  expect(await sees(bob, id)).toMatchObject({ level: 2, ownerId: await idOf(bob) });
  expect(await sees(ann, id)).toMatchObject({ level: 1 });
  expect(await status(ann, `/folders/${id}`, "PATCH", { name: "x" })).toBe(403);
});

test("stars are personal", async () => {
  const id = await record(ann);
  await ann(`/meetings/${id}/star`, "PUT");
  expect([await lists(ann, "?view=starred", id), await lists(bob, "?view=starred", id)]).toEqual([
    true,
    false,
  ]);
});

test("only the owner can take something out of a private folder", async () => {
  const ann = person("ann-move@example.com"),
    bob = person("bob-move@example.com"),
    id = async (r: Promise<Response>) => ((await (await r).json()) as { id: string }).id,
    bobId = await idOf(bob);
  const hr = await id(ann("/folders", "POST", { name: "HR", private: true })),
    sub = await id(ann("/folders", "POST", { name: "Reviews", parentId: hr }));
  const m = await id(
    ann("/meetings", "POST", {
      filename: "a.mp3",
      contentType: "audio/mpeg",
      size: 3,
      language: "en",
      folderId: hr,
    }),
  );
  const his = await id(bob("/folders", "POST", { name: "Bob's", private: true }));
  await ann(`/folders/${hr}/sharing/${bobId}`, "PUT", { level: 2 });
  expect((await bob(`/meetings/${m}`, "PATCH", { folderId: null })).status).toBe(403);
  const open = await id(bob("/folders", "POST", { name: "For all" }));
  expect((await bob(`/folders/${sub}`, "PATCH", { parentId: open })).status).toBe(403);
  expect((await bob(`/meetings/${m}`, "PATCH", { folderId: sub })).status).toBe(204);
  expect((await bob(`/meetings/${m}`, "PATCH", { folderId: his })).status).toBe(204);
  expect((await ann(`/meetings/${m}`, "PATCH", { folderId: null })).status).toBe(204);
});
test("a recording for a folder that is gone stays with the person who made it", async () => {
  const ann = person("ann-lost@example.com"),
    bob = person("bob-lost@example.com");
  const { id } = (await (
    await ann("/meetings", "POST", {
      filename: "a.mp3",
      contentType: "audio/mpeg",
      size: 3,
      language: "en",
      folderId: "gone",
    })
  ).json()) as { id: string };
  expect((await ann(`/meetings/${id}`)).status).toBe(200);
  expect((await bob(`/meetings/${id}`)).status).toBe(404);
});
