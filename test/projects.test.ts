import { meetingRow } from "./factories/meeting";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { AskEvent, Chat, ChatItem } from "../shared/ask";
import { MAX_BRIEF, MAX_PROJECT_WORDS, type Project } from "../shared/projects";
import type { Folder, Level } from "../shared/library";
import type { Meeting, MeetingListItem } from "../shared/meetings";
import { idOf, person, serveKeys, type Someone } from "./people";

beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());
const ann = person("ann-p@example.com"),
  bob = person("bob-p@example.com"),
  cat = person("cat-p@example.com");
const read = async <T>(r: Promise<Response>) => (await (await r).json()) as T;
const make = async (who: Someone, name: string, parentId: string | null = null, hidden = false) =>
  (await read<{ id: string }>(who("/folders", "POST", { name, parentId, private: hidden }))).id;
const seen = async (who: Someone, id: string) =>
  (await read<Folder[]>(who("/folders"))).find((f) => f.id === id);
const share = async (who: Someone, kind: "folders" | "meetings", id: string, to: Someone, level: Level) =>
  expect((await who(`/${kind}/${id}/sharing/${await idOf(to)}`, "PUT", { level })).status).toBe(204);
const describe = (who: Someone, id: string, brief: string, words: string[], rev = 0) =>
  who(`/projects/${id}`, "PUT", { brief, words, rev });
async function record(owner: Someone, folderId: string | null, everyone = 2, text = "hello") {
  const id = crypto.randomUUID();
  await env.DB.batch([
    meetingRow(id, { ownerId: await idOf(owner), everyone, folderId }),
    env.DB.prepare("INSERT INTO segments VALUES (?, 0, 'speaker_0', 0, 1, ?)").bind(id, text),
  ]);
  return id;
}
const settled = (who: Someone, id: string) =>
  vi.waitFor(
    async () => {
      const m = await read<Meeting>(who(`/meetings/${id}`));
      expect(["ready", "failed"]).toContain(m.status);
      return m;
    },
    { timeout: 8000, interval: 50 },
  );
/** What the AI was sent for these minutes. */
const asked = (m: Meeting) => m.summary!.sections[0]!.blocks.map((b) => b.text).join("\n");
async function minutes(who: Someone, id: string) {
  expect((await who(`/meetings/${id}/summarize`, "POST", {})).status).toBe(202);
  return asked(await settled(who, id));
}

test("a folder without a parent is a project, and folders cannot leave projects", async () => {
  const project = await make(ann, "Client A"),
    folder = await make(ann, "Weekly", project),
    other = await make(ann, "Client B");
  expect(await seen(ann, project)).toMatchObject({ root: true, parentId: null });
  expect(await seen(ann, folder)).toMatchObject({ root: false, parentId: project });
  expect((await ann(`/folders/${folder}`, "PATCH", { parentId: null })).status).toBe(400);
  expect((await ann(`/folders/${folder}`, "PATCH", { parentId: other })).status).toBe(204);
  expect((await ann(`/folders/${other}`, "PATCH", { name: "Client C", parentId: null })).status).toBe(204);
});

test("projects are listed by the latest change to what a person can open in them", async () => {
  const old = await make(ann, "Old"),
    inner = await make(ann, "Inner", old),
    other = await make(ann, "Other"),
    hidden = await make(bob, "Bob's part", other, true);
  const talk = await record(ann, inner),
    mine = await record(bob, hidden),
    quiet = await record(ann, other);
  await env.DB.batch([
    env.DB.prepare("UPDATE folders SET updated_at = NULL, created_at = 5 WHERE id IN (?, ?, ?, ?)").bind(
      old,
      inner,
      other,
      hidden,
    ),
    env.DB.prepare("UPDATE meetings SET created_at = 10 WHERE id IN (?, ?)").bind(talk, mine),
    env.DB.prepare("UPDATE meetings SET created_at = 20 WHERE id = ?").bind(quiet),
  ]);
  const order = async (who: Someone) =>
      (await read<Folder[]>(who("/folders")))
        .filter((f) => f.id === old || f.id === other)
        .map((f) => f.name),
    at = async (who: Someone, id: string) => (await seen(who, id))!.updatedAt;
  expect([await order(ann), await at(ann, old), await at(ann, other)]).toEqual([["Other", "Old"], 10, 20]);
  // Looking and exporting are not changes. A comment is, also deep inside.
  await ann(`/meetings/${talk}`);
  await ann(`/meetings/${talk}/exports`, "POST", { format: "txt" });
  expect(await order(ann)).toEqual(["Other", "Old"]);
  expect((await cat(`/meetings/${talk}/comments`, "POST", { text: "Hm" })).status).toBe(201);
  expect(await order(ann)).toEqual(["Old", "Other"]);
  // A change that failed does not count, and nobody learns that something happened in a place they cannot open.
  expect((await ann(`/meetings/${quiet}/segments/99`, "PATCH", { text: "x" })).ok).toBe(false);
  expect((await bob(`/meetings/${mine}`, "PATCH", { title: "Secret" })).status).toBe(204);
  expect([await at(cat, other), await order(cat)]).toEqual([20, ["Old", "Other"]]);
  expect(await order(bob)).toEqual(["Other", "Old"]);
  expect((await describe(ann, old, "New brief", [])).status).toBe(200);
  expect(await order(bob)).toEqual(["Old", "Other"]);
  const fresh = await make(ann, "Fresh");
  expect((await read<Folder[]>(ann("/folders")))[0]!.id).toBe(fresh);
});

test("a folder shared out of a closed project is not shown as a project", async () => {
  const project = await make(ann, "Closed", null, true),
    folder = await make(ann, "Open part", project);
  await share(ann, "folders", folder, bob, 2);
  expect(await seen(bob, folder)).toMatchObject({ root: false, parentId: null, given: true });
  expect(await seen(bob, project)).toBeUndefined();
  expect((await bob(`/projects/${project}`)).status).toBe(404);
  expect((await bob(`/projects/${folder}`)).status).toBe(404);
});

test("a member opens what is added to the project later, until they are removed", async () => {
  const project = await make(ann, "Members", null, true),
    folder = await make(ann, "Calls", project);
  await share(ann, "folders", project, bob, 1);
  const id = await record(ann, folder, 0);
  expect([(await bob(`/meetings/${id}`)).status, (await cat(`/meetings/${id}`)).status]).toEqual([200, 404]);
  await share(ann, "folders", project, bob, 0);
  expect((await bob(`/meetings/${id}`)).status).toBe(404);
});

test("a project that moves into another one becomes a folder without a description", async () => {
  const project = await make(ann, "Small"),
    big = await make(ann, "Big");
  expect((await describe(ann, project, "About it", ["kintone"])).status).toBe(200);
  await ann(`/folders/${project}`, "PATCH", { parentId: big });
  expect(await seen(ann, project)).toMatchObject({ root: false, parentId: big });
  expect((await ann(`/projects/${project}`)).status).toBe(404);
  expect((await describe(ann, project, "Again", [])).status).toBe(404);
  expect(await env.DB.prepare("SELECT 1 FROM projects WHERE folder_id = ?").bind(project).first()).toBeNull();
});

test("deleting a project keeps every record, and changes nobody's access to any", async () => {
  // Made up of everything access can come from: owners, grants and closed places, at each depth.
  let seed = 7;
  const roll = (n: number) => (seed = (seed * 48271) % 2147483647) % n,
    people = [ann, bob, cat],
    ids = await Promise.all(people.map(idOf)),
    all: string[] = [];
  const levels = (id: string) =>
    Promise.all(
      people.map(async (p) => {
        const response = await p(`/meetings/${id}`);
        if (!response.ok) {
          expect([403, 404]).toContain(response.status);
          return 0;
        }
        return ((await response.json()) as Meeting).level;
      }),
    );
  for (let round = 0; round < 6; round++) {
    const folders: string[] = [],
      records: string[] = [];
    for (let i = 0; i < 6; i++) {
      const id = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO folders (id, name, parent_id, created_at, owner_id, everyone) VALUES (?, ?, ?, 0, ?, ?)",
      )
        .bind(id, `f${i}`, i ? folders[roll(i)]! : null, i ? [null, ...ids][roll(4)]! : ids[0]!, roll(3))
        .run();
      folders.push(id);
      if (roll(2))
        await env.DB.prepare("INSERT INTO grants (user_id, folder_id, level, created_at) VALUES (?, ?, ?, 0)")
          .bind(ids[roll(3)]!, id, 1 + roll(2))
          .run();
    }
    for (let i = 0; i < 8; i++) {
      const id = await record(people[roll(3)]!, folders[roll(6)]!, roll(3));
      if (roll(2))
        await env.DB.prepare(
          "INSERT INTO grants (user_id, meeting_id, level, created_at) VALUES (?, ?, ?, 0)",
        )
          .bind(ids[roll(3)]!, id, 1 + roll(2))
          .run();
      records.push(id);
    }
    const before = await Promise.all(records.map(levels));
    expect((await ann(`/folders/${folders[0]}`, "DELETE")).status).toBe(204);
    expect(await Promise.all(records.map(levels))).toEqual(before);
    expect(
      await env.DB.prepare("SELECT count(*) AS n FROM folders WHERE id IN (SELECT value FROM json_each(?))")
        .bind(JSON.stringify(folders))
        .first("n"),
    ).toBe(0);
    expect(
      await env.DB.prepare(
        "SELECT count(*) AS n FROM meetings WHERE folder_id IS NULL AND id IN (SELECT value FROM json_each(?))",
      )
        .bind(JSON.stringify(records))
        .first("n"),
    ).toBe(records.length);
    all.push(...before.map(String));
  }
  // The made-up projects held records people could not open, could view, and could edit.
  expect(new Set(all.join().split(",")).size).toBe(3);
});

test("a project with somebody's private folder in it can only be deleted by who may change that folder", async () => {
  const project = await make(ann, "Open to all"),
    hidden = await make(bob, "Bob's own", project, true),
    id = await record(bob, hidden);
  expect((await cat(`/folders/${project}`, "DELETE")).status).toBe(403);
  expect((await read<MeetingListItem[]>(bob(`/meetings?folder=${hidden}`))).map((m) => m.id)).toEqual([id]);
  await bob(`/folders/${hidden}`, "DELETE");
  expect((await cat(`/folders/${project}`, "DELETE")).status).toBe(204);
  expect([(await bob(`/meetings/${id}`)).status, (await cat(`/meetings/${id}`)).status]).toEqual([200, 404]);
});

test("a description is checked, and two people cannot overwrite each other", async () => {
  const id = await make(ann, "Described", null, true);
  await share(ann, "folders", id, bob, 1);
  expect(await read<Project>(ann(`/projects/${id}`))).toEqual({ brief: "", words: [], rev: 0 });
  expect(await read(describe(ann, id, " About it ", ["kintone", "霧山", "Kintone"]))).toEqual({ rev: 1 });
  expect(await read<Project>(bob(`/projects/${id}`))).toEqual({
    brief: "About it",
    words: ["kintone", "霧山"],
    rev: 1,
  });
  expect((await describe(ann, id, "Late", [])).status).toBe(409);
  expect((await describe(bob, id, "Not mine", [], 1)).status).toBe(403);
  expect((await cat(`/projects/${id}`)).status).toBe(404);
  for (const [brief, words] of [
    ["x".repeat(MAX_BRIEF + 1), []],
    ["", ["<b>"]],
    ["", Array.from({ length: MAX_PROJECT_WORDS + 1 }, (_, i) => `w${i}`)],
    [1, []],
    ["", "word"],
  ] as const)
    expect((await ann(`/projects/${id}`, "PUT", { brief, words, rev: 1 })).status).toBe(400);
  expect((await describe(ann, id, "Newer", [], 1)).status).toBe(200);
});

test("minutes know about the project, from any folder in it, and only that", async () => {
  const a = await make(ann, "ココログ", null, true),
    deep = await make(ann, "Calls", await make(ann, "2026", a)),
    b = await make(ann, "Other"),
    id = await record(ann, null);
  const plain = await minutes(ann, id);
  expect(plain).not.toContain("Background about");
  await ann(`/meetings/${id}`, "PATCH", { folderId: b });
  // A project nobody has described changes nothing.
  expect(await minutes(ann, id)).toBe(plain);
  await describe(ann, a, "霧山さんはお客様です。", ["kintone"]);
  await describe(ann, b, "Something else", []);
  await ann(`/meetings/${id}`, "PATCH", { folderId: deep });
  const told = await minutes(ann, id);
  expect(told).toContain('Background about the project "ココログ"');
  expect(told).toContain("霧山さんはお客様です。\nNames and terms, as they are written: kintone");
  expect(told).not.toContain("Something else");
  // Someone who was given only this record could have the AI repeat what the project says.
  await share(ann, "meetings", id, bob, 2);
  expect(await minutes(bob, id)).toBe(plain);
  await share(ann, "folders", a, bob, 1);
  expect(await minutes(bob, id)).toBe(told);
});

test("the words of a project come before those of the workspace", async () => {
  const id = await make(ann, "Words"),
    bytes = new TextEncoder().encode("project words");
  await ann("/vocabulary", "POST", { words: ["OpenMimi", "KINTONE"] });
  await describe(ann, id, "", ["kintone", "霧山"]);
  const m = await read<{ id: string }>(
    ann("/meetings", "POST", {
      filename: "a.mp3",
      contentType: "audio/mpeg",
      size: bytes.length,
      language: "ja+en",
      folderId: id,
    }),
  );
  await env.FILES.put(`${m.id}/audio`, bytes);
  await env.DB.prepare("UPDATE meetings SET status = 'failed' WHERE id = ?").bind(m.id).run();
  expect((await ann(`/meetings/${m.id}/transcribe`, "POST", { language: "ja+en" })).status).toBe(202);
  expect((await settled(ann, m.id)).segments.at(-1)!.text.split("/").slice(3)).toEqual([
    "kintone",
    "霧山",
    "OpenMimi",
  ]);
});

test("questions about a project stay in it, and end with access to it", async () => {
  const project = await make(ann, "Asked", null, true),
    folder = await make(ann, "Inside", project);
  await describe(ann, project, "Secret brief", []);
  await share(ann, "folders", project, bob, 1);
  // The stand-in reads record 2 and searches for "sounds".
  const inside = [
      await record(ann, folder, 0, "It sounds fine in here."),
      await record(ann, project, 0, "It sounds fine too."),
    ],
    outside = await record(bob, null, 0, "It sounds bad out there.");
  const events = async (r: Response) =>
      (await r.text())
        .trim()
        .split("\n\n")
        .map((x) => JSON.parse(x.slice(6)) as AskEvent),
    text = (e: AskEvent[]) => e.map((x) => (x.type === "text" ? x.text : "")).join("");
  const e = await events(await bob("/ask", "POST", { question: "How does it sound?", folder: project })),
    chat = (e[0] as { id: string }).id;
  expect(text(e)).toContain("sounds fine in here");
  expect(text(e)).toContain("sounds fine too");
  expect(text(e)).not.toContain("out there");
  expect((e.at(-1) as Extract<AskEvent, { type: "done" }>).sources.map((s) => s.id).sort()).toEqual(
    inside.toSorted(),
  );
  expect(text(await events(await bob("/ask", "POST", { question: "And everywhere?" })))).toContain(
    "out there",
  );
  expect((await read<Chat>(bob(`/chats/${chat}`))).folderId).toBe(project);
  expect((await read<ChatItem[]>(bob("/chats"))).find((c) => c.id === chat)).toMatchObject({
    folderId: project,
  });
  expect((await cat("/ask", "POST", { question: "x", folder: project })).status).toBe(404);
  await share(ann, "folders", project, bob, 0);
  expect((await bob("/ask", "POST", { question: "Still there?", chat })).status).toBe(404);
  // Chats are private, so whoever deletes the project must not take them along, and they must not widen to all records either.
  await ann(`/folders/${project}`, "DELETE");
  expect((await read<Chat>(bob(`/chats/${chat}`))).messages).toHaveLength(2);
  expect((await bob("/ask", "POST", { question: "And now?", chat })).status).toBe(404);
  expect((await read<MeetingListItem[]>(bob("/meetings"))).some((m) => m.id === outside)).toBe(true);
});
