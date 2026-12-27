import { env } from "cloudflare:workers";
import { beforeAll, afterAll, vi, test, expect } from "vitest";
import { person, serveKeys, idOf } from "./people";
import { meetingRow } from "./factories/meeting";
import { syncKnowledge } from "../worker/knowledge";
import type { Knowledge, Command, Fact } from "../shared/knowledge";
beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());
const me = person("editor-k@example.org"),
  other = person("viewer-k@example.org");
async function setup(hidden = false) {
  const { id } = (await (
    await me("/folders", "POST", { name: "Demo", parentId: null, private: hidden })
  ).json()) as { id: string };
  const path = "/projects/" + id + "/knowledge";
  const read = async () => (await (await me(path)).json()) as Knowledge;
  const post = async (command: Command, rev?: number) => {
    const res = await me(path, "POST", { ...command, rev: rev ?? (await read()).rev });
    expect(res.status).toBe(200);
    return (await res.json()) as Knowledge;
  };
  const record = async (text: string, createdAt: number, everyone = 2) => {
    const mid = crypto.randomUUID();
    await env.DB.batch([
      meetingRow(mid, { folderId: id, ownerId: await idOf(me), createdAt, everyone }),
      env.DB.prepare("INSERT INTO segments VALUES (?,0,'Ada',12,15,?)").bind(mid, text),
    ]);
    return mid;
  };
  const settled = () =>
    vi.waitFor(
      async () => {
        const k = await read();
        expect(k.running).toBe(false);
        return k;
      },
      { timeout: 5000 },
    );
  return { path, id, read, post, record, settled };
}
test("editors control shared knowledge, concurrent writes and read-only access", async () => {
  const { id, path, post, read } = await setup(true);
  expect((await other(path)).status).toBe(404);
  expect((await me("/folders/" + id + "/sharing/" + (await idOf(other)), "PUT", { level: 1 })).status).toBe(
    204,
  );
  expect((await other(path)).status).toBe(200);
  expect((await other(path, "POST", { op: "update", rev: 0 })).status).toBe(403);
  const fact = { kind: "question", title: "Who?", detail: "", owner: "", due: "", status: "open" } as const;
  const k = await post({ op: "save", fact });
  expect(k.entries[0]).toMatchObject({ locked: true, source: null, confirmed: true });
  expect((await me(path, "POST", { op: "update", rev: 0 })).status).toBe(409);
  expect((await me(path, "POST", { op: "save", fact: { ...fact, due: "2026-02-30" }, rev: 1 })).status).toBe(
    400,
  );
  await post({ op: "dismiss", id: k.entries[0]!.id });
  expect((await read()).entries[0]!.dismissed).toBe(true);
});
test("the scheduler updates a new project until an editor disables automatic updates", async () => {
  const { read, post, record } = await setup();
  await record("Initial", 10);
  await syncKnowledge(env);
  expect(await read()).toMatchObject({ auto: true, processed: 1 });
  await post({ op: "auto", enabled: false });
  await record("Conflict", 20);
  await syncKnowledge(env);
  expect(await read()).toMatchObject({ auto: false, processed: 1, total: 2 });
});

test("incremental updates, review, rebuild and protected edits", async () => {
  const { read, post, record, settled } = await setup();
  await record("Initial", 10);
  await record("Private", 11, 0);
  await post({ op: "auto", enabled: true });
  const k = await settled();
  expect(k).toMatchObject({ processed: 1, total: 1, error: null, runs: [{ input: 100, output: 20 }] });
  const id = k.entries[0]!.id;
  await record("Conflict", 20);
  await syncKnowledge(env);
  const next = await read();
  expect(next.entries).toHaveLength(1);
  expect(next.entries[0]).toMatchObject({
    due: "2027-01-10",
    pending: { due: "2027-01-17", source: { quote: "Conflict", start: 12 } },
  });
  const accepted = await post({ op: "accept", id });
  expect(accepted.entries[0]).toMatchObject({ due: "2027-01-17", history: [{ due: "2027-01-10" }] });
  await post({ op: "save", id, fact: { ...accepted.entries[0]!, owner: "Sam" } });
  await post({ op: "rebuild" });
  expect((await settled()).entries[0]).toMatchObject({ owner: "Sam", locked: true, source: null });
  await post({ op: "update" });
  expect((await settled()).runs).toHaveLength(2);
});
test("changed, out-of-order and removed sources invalidate dependent facts", async () => {
  const { post, record, settled, read } = await setup();
  const first = await record("Original", 10);
  await record("Conflict", 20);
  await post({ op: "update" });
  expect((await settled()).processed).toBe(2);
  await record("Earlier", 5);
  expect((await read()).entries).toEqual([]);
  await post({ op: "update" });
  expect((await settled()).processed).toBe(3);
  await env.DB.prepare("UPDATE segments SET text='Changed' WHERE meeting_id=?").bind(first).run();
  expect((await read()).processed).toBe(1);
  await post({ op: "update" });
  expect(JSON.stringify(await settled())).not.toContain("Original");
  await env.DB.prepare("UPDATE meetings SET everyone=0 WHERE id=?").bind(first).run();
  expect(JSON.stringify(await read())).not.toContain("Changed");
  await env.DB.prepare("DELETE FROM meetings WHERE id=?").bind(first).run();
  expect((await read()).processed).toBe(1);
});
test("invalid evidence stops processing and leaves existing facts accessible", async () => {
  const { post, record, settled } = await setup();
  await record("Good", 10);
  await record("Invalid", 20);
  await post({ op: "update" });
  const k = await settled();
  expect(k).toMatchObject({ error: "failed", processed: 1, total: 2 });
  expect(k.entries[0]?.source?.quote).toBe("Good");
});
test("a project loses all derived evidence when a nested folder is restricted", async () => {
  const { post, read, record, settled, id } = await setup();
  const mid = await record("Restricted", 10);
  const folder = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO folders(id,name,parent_id,created_at,everyone) VALUES (?,'Nested',?,1,2)",
    ).bind(folder, id),
    env.DB.prepare("UPDATE meetings SET folder_id=? WHERE id=?").bind(folder, mid),
  ]);
  await post({ op: "update" });
  const item = (await settled()).entries[0]!;
  await post({ op: "save", id: item.id, fact: { ...item, title: "Correction" } });
  await env.DB.prepare("UPDATE folders SET everyone=0 WHERE id=?").bind(folder).run();
  expect(await read()).toMatchObject({ total: 0, processed: 0, runs: [], entries: [] });
});
test("review decisions stay attached to the value that was proposed", async () => {
  const { post, record, settled } = await setup();
  await record("First", 10);
  await record("Conflict", 20);
  await post({ op: "update" });
  const { id } = (await settled()).entries[0]!;
  await post({ op: "reject", id });
  await record("Conflict", 30);
  await post({ op: "rebuild" });
  const rebuilt = await settled();
  expect(rebuilt.entries[0]!.pending).toBeUndefined();
  await post({ op: "dismiss", id });
  await post({ op: "rebuild" });
  expect((await settled()).entries[0]?.dismissed).toBe(true);
  expect((await post({ op: "restore", id })).entries[0]?.dismissed).toBe(false);
});
test.each([
  [undefined, undefined, "cx/gpt-6.2-sol", "medium"],
  ["fixture", "high", "fixture", "high"],
  ["another", undefined, "another", undefined],
] as const)(
  "knowledge model %s with effort %s reports token usage and keeps provider errors private",
  async (model, effort, expectedModel, expectedEffort) => {
    const { path, record, settled } = await setup();
    await record("First", 10);
    const { access } = await import("./people");
    const custom = person("editor-k@example.org", {
      ...access,
      KNOWLEDGE_BASE_URL: "https://knowledge.test/v1/",
      KNOWLEDGE_API_KEY: "test-only",
      KNOWLEDGE_MODEL: model,
      KNOWLEDGE_EFFORT: effort,
    });
    const previous = fetch;
    let deny = false;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url !== "https://knowledge.test/v1/chat/completions") return previous(url, init);
      const body = JSON.parse(String(init?.body));
      if (body.model !== expectedModel || body.reasoning_effort !== expectedEffort || deny)
        return new Response("subscription test-only", { status: 403 });
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ changes: [] }) } }],
        usage: { prompt_tokens: 15, completion_tokens: 4 },
      });
    });
    try {
      expect((await custom(path, "POST", { op: "update", rev: 0 })).status).toBe(200);
      const k = await settled();
      expect(k).toMatchObject({ processed: 1, runs: [{ model: expectedModel, input: 15, output: 4 }] });
      deny = true;
      await custom(path, "POST", { op: "rebuild", rev: k.rev });
      const failed = await settled();
      expect(failed.error).toBe("provider_access");
      expect(JSON.stringify(failed)).not.toContain("test-only");
    } finally {
      vi.stubGlobal("fetch", previous);
    }
  },
);
test("routine changes need no approval and proposals cannot replace agreed dates", async () => {
  const { record, post, settled } = await setup();
  await record("Initial", 10);
  await record("Proposal", 20);
  await post({ op: "update" });
  let item = (await settled()).entries[0]!;
  expect(item.due).toBe("2027-01-10");
  expect(item.proposal?.due).toBe("2027-01-17");
  expect(item.pending).toBeUndefined();
  await record("Moved", 30);
  await post({ op: "update" });
  item = (await settled()).entries[0]!;
  expect(item.due).toBe("2027-01-17");
  expect(item.pending).toBeUndefined();
  expect(item.proposal).toBeUndefined();
  await record("Complete", 40);
  await post({ op: "update" });
  item = (await settled()).entries[0]!;
  expect(item.status).toBe("resolved");
  expect(item.pending).toBeUndefined();
  expect(item.history).toHaveLength(2);
});

test("project references feed speech, minutes and questions only for project members", async () => {
  const { backgroundFor, backgroundOf, explain, wordsFor } = await import("../worker/projects");
  const { reach } = await import("../worker/access");
  const { id, record, post, path } = await setup(true);
  const mid = await record("Review", 12);
  const person = {
    kind: "person",
    title: "Ada Chen",
    detail: "Support lead",
    owner: "",
    due: "",
    status: "open",
    aliases: ["AC", "Ada"],
    pronunciation: "Aida",
  } as const;
  const first = await post({ op: "save", fact: { ...person, aliases: [...person.aliases] } });
  const personId = first.entries[0]!.id;
  const term = {
    kind: "term",
    title: "PRA",
    detail: "Pre-release audit",
    owner: "",
    due: "",
    status: "open",
  } as const;
  await post({ op: "save", fact: term });
  const saved = await post({ op: "save", fact: { ...term, title: "Proposed", status: "proposed" } });
  expect(
    (await me(path, "POST", { op: "save", fact: { ...term, title: "pra" }, rev: saved.rev })).status,
  ).toBe(400);
  expect(
    (await me(path, "POST", { op: "save", fact: { ...term, aliases: [7] }, rev: saved.rev })).status,
  ).toBe(400);
  const db = env.DB,
    user = await reach(db, { id: await idOf(me) });
  expect(await wordsFor(db, user, mid)).toEqual(
    expect.arrayContaining(["Ada Chen", "AC", "Ada", "Aida", "PRA"]),
  );
  expect(await wordsFor(db, user, mid)).not.toContain("Proposed");
  expect(explain(await backgroundFor(db, user, mid))).toContain("Support lead");
  expect(explain(await backgroundOf(db, user, id, true))).toContain("Pre-release audit");
  expect((await other(path)).status).toBe(404);
  await me("/meetings/" + mid + "/sharing/" + (await idOf(other)), "PUT", { level: 1 });
  const guest = await reach(db, { id: await idOf(other) });
  expect(await backgroundFor(db, guest, mid)).toBeNull();
  expect(await wordsFor(db, guest, mid)).not.toContain("Ada Chen");
  await post({
    op: "save",
    id: personId,
    fact: { ...person, title: "Ada Lim", aliases: [], pronunciation: "" },
  });
  const changed = await wordsFor(db, user, mid);
  expect(changed).toContain("Ada Lim");
  expect(changed).not.toContain("AC");
  expect(changed).not.toContain("Aida");
  await post({ op: "dismiss", id: personId });
  expect(await wordsFor(db, user, mid)).not.toContain("Ada Lim");
  await post({ op: "restore", id: personId });
  expect(await wordsFor(db, user, mid)).toContain("Ada Lim");
});

test("a disputed meeting term stays out of the vocabulary until resolved and disappears with its source", async () => {
  const { record, post, settled } = await setup();
  const { wordsFor } = await import("../worker/projects");
  const { reach } = await import("../worker/access");
  const user = await reach(env.DB, { id: await idOf(me) });
  const first = await record("Define PRA", 11);
  await record("Dispute PRA", 12);
  await post({ op: "update" });
  const item = (await settled()).entries[0]!;
  expect(item.source?.recordedAt).toBe(11);
  expect(item.pending?.detail).toBe("Post-release audit");
  expect(await wordsFor(env.DB, user, first)).not.toContain("PRA");
  await post({ op: "reject", id: item.id });
  expect(await wordsFor(env.DB, user, first)).toContain("PRA");
  await env.DB.prepare("UPDATE meetings SET everyone=0 WHERE id=?").bind(first).run();
  expect(await wordsFor(env.DB, user, first)).not.toContain("PRA");
});

test("only a later meeting resumes paused work, even for a repeat mention of a manual entry", async () => {
  const { post, record, settled } = await setup();
  await record("Initial", 10);
  await post({ op: "update" });
  const draft = (await settled()).entries[0]!;
  const id = draft.id;
  await post({ op: "save", id, fact: { ...draft, owner: "Sam" } });
  await post({ op: "pause", id });
  await record("Moved", 20);
  await post({ op: "update" });
  expect((await settled()).entries[0]?.pausedAt).toBeDefined();
  await record("Mention draft", Date.now() + 1000);
  await post({ op: "update" });
  const result = await settled();
  expect(result.entries).toHaveLength(1);
  expect(result.entries[0]?.pausedAt).toBeUndefined();
  expect(result.entries[0]).toMatchObject({ owner: "Sam", locked: true, due: draft.due });
  await post({ op: "defer", id, until: "2030-02-10" });
  await record("Mention draft", Date.now() + 2000);
  await post({ op: "update" });
  expect((await settled()).entries[0]).toMatchObject({ deferredUntil: "2030-02-10", due: draft.due });
  expect((await post({ op: "resume", id })).entries[0]?.deferredUntil).toBeUndefined();
});

test("cleanup checks the complete selection and commits and undoes it in one revision", async () => {
  const { id, path, read, post, settled } = await setup(true);
  const { currentFacts } = await import("../worker/knowledge");
  const fact = {
    kind: "question",
    title: "Queue owner",
    detail: "",
    owner: "",
    due: "",
    status: "open",
  } as const;
  const create = async (f: Fact) => (await post({ op: "save", fact: f })).entries.at(-1)!.id;
  const question = await create(fact);
  const risk = await create({ ...fact, kind: "risk", title: "Queue size" });
  const decision = await create({ ...fact, kind: "decision", title: "Queue limit" });
  const done = await create({ ...fact, kind: "action", title: "Closed", status: "resolved" });
  const hidden = await create({ ...fact, kind: "scope", title: "Hidden" });
  const term = await create({ ...fact, kind: "term", title: "Word" });
  const deferred = await create({ ...fact, kind: "action", title: "Later" });
  await post({ op: "defer", id: deferred, until: "2099-02-01" });
  await post({ op: "dismiss", id: hidden });
  await me("/folders/" + id + "/sharing/" + (await idOf(other)), "PUT", { level: 1 });
  const before = await read();
  const ids = [question, risk, decision];
  const batch = { op: "pauseMany", ids, rev: before.rev } as const;
  expect((await other(path, "POST", batch)).status).toBe(403);
  for (const invalid of [[], [question, question], null]) {
    expect((await me(path, "POST", { ...batch, ids: invalid })).status).toBe(400);
  }
  for (const invalid of [done, hidden, term, deferred, "not-in-project"]) {
    expect((await me(path, "POST", { ...batch, ids: [question, invalid] })).status).toBe(409);
  }
  expect(await read()).toEqual(before);
  const paused = await post(batch);
  expect(paused.rev).toBe(before.rev + 1);
  expect((await me(path, "POST", batch)).status).toBe(409);
  const query = "/knowledge?project=" + id + "&q=Queue";
  expect(await (await me(query)).json()).toEqual([]);
  expect((await currentFacts(env.DB, id)).some((e) => e.title.includes("Queue"))).toBe(false);
  expect(paused.entries.filter((e) => e.pausedAt).map((e) => e.id)).toEqual(ids);
  expect(paused.entries.filter((e) => !e.pausedAt)).toEqual(
    before.entries.filter((e) => !ids.includes(e.id)),
  );
  const undo = await post({ op: "resumeMany", ids });
  expect(undo.rev).toBe(paused.rev + 1);
  expect(undo.entries).toEqual(before.entries);
  expect(await (await me(query)).json()).toHaveLength(3);
  await post({ op: "pause", id: risk });
  await post({ op: "rebuild" });
  expect((await settled()).entries.find((e) => e.id === risk)?.pausedAt).toBeDefined();
  expect((await post({ op: "resume", id: risk })).entries).toEqual(before.entries);
});

test("an old import cannot clear a pause and a newer mention reopens only the matching entry", async () => {
  const { record, post, settled } = await setup();
  await record("Initial", 100);
  await post({ op: "update" });
  const draft = (await settled()).entries[0]!;
  const other = (
    await post({
      op: "save",
      fact: {
        kind: "question",
        status: "open",
        title: "Is the report ready?",
        detail: "",
        owner: "",
        due: "",
      },
    })
  ).entries.at(-1)!;
  const paused = await post({ op: "pauseMany", ids: [draft.id, other.id] });
  const at = paused.entries[0]!.pausedAt!;
  await record("Complete", at - 100);
  await record("Moved", at);
  await post({ op: "update" });
  expect((await settled()).entries).toEqual(paused.entries);
  await record("Mention draft", at + 100);
  await post({ op: "update" });
  const after = (await settled()).entries;
  expect(after.find((e) => e.id === other.id)).toEqual(paused.entries.find((e) => e.id === other.id));
  expect(after.find((e) => e.id === draft.id)).toEqual({ ...draft, lastMentionedAt: at + 100 });
  await post({ op: "rebuild" });
  const rebuilt = (await settled()).entries;
  expect(rebuilt.find((e) => e.id === draft.id)?.pausedAt).toBeUndefined();
  expect(rebuilt.find((e) => e.id === other.id)?.pausedAt).toBeDefined();
});

test("explicit mentions of a paused question can reach the prompt even after bulk cleanup", async () => {
  const { edit, processSource } = await import("../worker/knowledge/engine");
  const state: import("../worker/knowledge/engine").State = new Map();
  for (let i = 0; i < 225; i++) {
    const id = String(i);
    const fact = {
      kind: "question" as const,
      title: `Who reviews invoice ${i}?`,
      owner: "",
      due: "",
      status: "open" as const,
      detail: "",
    };
    edit(state, { at: 1, command: { op: "save", id, fact } });
    edit(state, { at: 2, command: { op: "pause", id } });
  }
  edit(state, { at: 2, command: { op: "resume", id: "223" } });
  const title = state.get("224")!.title;
  await processSource(
    state,
    { id: "recent", name: "Review", created: 3, revision: 1 },
    [{ idx: 0, speaker: "A", start: 0, text: title }],
    async ({ input }) => {
      const { existing } = JSON.parse(input);
      expect(existing.length).toBeLessThan(state.size);
      expect(existing.some((e: { title: string }) => e.title === state.get("223")!.title)).toBe(true);
      const match = existing.find((e: { title: string }) => e.title === title);
      expect(match?.paused).toBe(true);
      return { changes: [{ ...match, relation: "mention", segment: 0 }] };
    },
  );
  expect([...state.values()].filter((e) => !e.pausedAt).map((e) => e.id)).toEqual(["223", "224"]);
  expect(state.get("224")).toMatchObject({ lastMentionedAt: 3, locked: true, source: null, history: [] });
});
