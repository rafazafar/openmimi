import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Analytics } from "../shared/analytics";
import { type Flow, matches, type Rule, type Sweep } from "../shared/rules";
import type { Meeting, MeetingListItem } from "../shared/meetings";
import app from "../worker/index";
import { claim } from "../worker/library";
import { sweep } from "../worker/rules";
import { idOf, person, serveKeys } from "./people";

beforeAll(() => {
  serveKeys();
});
afterAll(() => {
  vi.unstubAllGlobals();
});
const a = person("ann@example.com"),
  b = person("ben@example.com"),
  DAY = 86_400_000;
const flow: Flow = {
  kind: "flow",
  inside: null,
  words: [],
  media: "any",
  spoken: null,
  folder: null,
  minutes: false,
  template: null,
  minutesLanguage: null,
  translate: null,
};
const old: Sweep = { kind: "sweep", what: "records", days: 30, folder: null };
const read = async <T>(r: Promise<Response> | Response) => (await r).json() as Promise<T>;
const made = async (r: Promise<Response>) => {
  const x = await r;
  expect(x.status).toBe(201);
  return ((await x.json()) as { id: string }).id;
};
/** A record made some days ago. */
async function record(owner: string | null, days: number, more: { folder?: string; deleted?: number } = {}) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO meetings (id, filename, language, status, upload_id, content_type, size, duration, created_at, folder_id, owner_id, everyone, deleted_at) VALUES (?, 'x.mp3', 'en', 'ready', '', 'audio/mpeg', 1, 60, ?, ?, ?, 2, ?)",
  )
    .bind(
      id,
      Date.now() - days * DAY,
      more.folder ?? null,
      owner,
      more.deleted === undefined ? null : Date.now() - more.deleted * DAY,
    )
    .run();
  return id;
}
const state = async (id: string) => {
  const r = await env.DB.prepare("SELECT deleted_at FROM meetings WHERE id = ?")
    .bind(id)
    .first<{ deleted_at: number | null }>();
  return !r ? "gone" : r.deleted_at ? "trash" : "kept";
};

test("a rule holds when all of its conditions do", () => {
  const m = {
    filename: "Sales call.mp3",
    contentType: "audio/mpeg",
    language: "en" as const,
    text: "About the 予算 for spring",
  };
  expect(matches(flow, m)).toBe(true);
  expect(matches({ ...flow, words: ["nothing", "SALES"] }, m)).toBe(true);
  expect(matches({ ...flow, words: ["予算"], media: "audio", spoken: "en" }, m)).toBe(true);
  expect(matches({ ...flow, words: ["予算"], media: "video" }, m)).toBe(false);
  expect(matches({ ...flow, spoken: "ja" }, m)).toBe(false);
  expect(matches({ ...flow, words: ["winter"] }, m)).toBe(false);
});

test("new records are sorted by their owner's rules, once", async () => {
  const folder = await made(a("/folders", "POST", { name: "Sales" })),
    other = await made(a("/folders", "POST", { name: "Other" }));
  await made(
    a("/rules", "POST", { name: "Sales", body: { ...flow, words: ["quarterly"], folder, translate: "ja" } }),
  );
  await made(
    b("/rules", "POST", { name: "Mine only", body: { ...flow, minutes: true, minutesLanguage: "fr" } }),
  );
  const off = await made(
    a("/rules", "POST", { name: "Off", body: { ...flow, minutes: true, minutesLanguage: "de" } }),
  );
  expect((await a(`/rules/${off}`, "PATCH", { enabled: false })).status).toBe(204);
  const upload = async (filename: string, folderId: string | null = null) => {
    const id = await made(
      a("/meetings", "POST", { filename, contentType: "audio/mpeg", size: 3, language: "en", folderId }),
    );
    const part = await read(a(`/meetings/${id}/parts/1`, "PUT", new Uint8Array([1, 2, 3])));
    expect((await a(`/meetings/${id}/complete`, "POST", { parts: [part] })).status).toBe(202);
    return vi.waitFor(
      async () => {
        const m = await read<Meeting>(a(`/meetings/${id}`));
        expect(m.status).toBe("ready");
        return m;
      },
      { timeout: 8000, interval: 50 },
    );
  };
  const hit = await upload("Quarterly numbers.mp3");
  expect(hit).toMatchObject({ folderId: folder, minutesLanguage: null });
  expect(hit.translations.map((t) => t.language)).toEqual(["ja"]);
  expect(await upload("Lunch.mp3")).toMatchObject({
    folderId: null,
    minutesLanguage: null,
    translations: [],
  });
  expect((await upload("Quarterly plan.mp3", other)).folderId).toBe(other);
  // Moved by hand and transcribed again: the rule must not take it back.
  await a(`/meetings/${hit.id}`, "PATCH", { folderId: null });
  await a(`/meetings/${hit.id}/transcribe`, "POST", { language: "en" });
  await vi.waitFor(async () => expect((await read<Meeting>(a(`/meetings/${hit.id}`))).status).toBe("ready"), {
    timeout: 8000,
    interval: 50,
  });
  expect((await read<Meeting>(a(`/meetings/${hit.id}`))).folderId).toBeNull();
});

test("a folder's rules run on what arrives in it, for people who may edit it", async () => {
  const folder = await made(a("/folders", "POST", { name: "Interviews" })),
    next = await made(a("/folders", "POST", { name: "Next" }));
  await made(
    a("/rules", "POST", {
      name: "Interviews",
      body: { ...flow, inside: folder, minutes: true, template: "interview", translate: "fr" },
    }),
  );
  await made(
    a("/rules", "POST", {
      name: "Saved only",
      enabled: false,
      body: { ...flow, inside: folder, translate: "de" },
    }),
  );
  expect(
    (await a("/rules", "POST", { name: "Round and round", body: { ...flow, inside: folder, folder: next } }))
      .ok,
  ).toBe(false);
  const settled = (id: string) =>
    vi.waitFor(
      async () => {
        const m = await read<Meeting>(b(`/meetings/${id}`));
        expect(m.status).toBe("ready");
        expect(m.translations.every((t) => t.status === "ready")).toBe(true);
        return m;
      },
      { timeout: 8000, interval: 50 },
    );
  const upload = async (folderId: string | null) => {
    const id = await made(
        b("/meetings", "POST", {
          filename: "talk.mp3",
          contentType: "audio/mpeg",
          size: 3,
          language: "en",
          folderId,
        }),
      ),
      part = await read(b(`/meetings/${id}/parts/1`, "PUT", new Uint8Array([1, 2, 3])));
    await b(`/meetings/${id}/complete`, "POST", { parts: [part] });
    return settled(id);
  };
  // Straight into the folder, by somebody else.
  const direct = await upload(folder);
  expect(direct.template).toBe("interview");
  expect(direct.translations.map((t) => t.language)).toEqual(["fr"]);
  // Moved in later: minutes nobody touched are generated again, once.
  const later = await upload(null);
  expect(later).toMatchObject({ template: null, translations: [] });
  await b(`/meetings/${later.id}`, "PATCH", { folderId: folder });
  const moved = await settled(later.id);
  expect(moved.template).toBe("interview");
  expect(moved.rev).toBe(later.rev + 1);
  expect(moved.translations.map((t) => t.language)).toEqual(["fr"]);
  await b(`/meetings/${later.id}`, "PATCH", { folderId: null });
  await b(`/meetings/${later.id}`, "PATCH", { folderId: folder });
  expect((await settled(later.id)).rev).toBe(moved.rev);
  // Corrected minutes stay as they are.
  const kept = await upload(null);
  expect((await b(`/meetings/${kept.id}/summary`, "PUT", { summary: kept.summary, rev: kept.rev })).ok).toBe(
    true,
  );
  await b(`/meetings/${kept.id}`, "PATCH", { folderId: folder });
  expect(await settled(kept.id)).toMatchObject({ template: null, rev: kept.rev + 1, edited: true });
  // Ann may work in Ben's folder, but a private record of his in there is none of her rules' business.
  const his = await made(b("/folders", "POST", { name: "Ben's" })),
    secret = await upload(null);
  await made(a("/rules", "POST", { name: "In Ben's", body: { ...flow, inside: his, translate: "fr" } }));
  expect((await b(`/meetings/${secret.id}/sharing`, "PATCH", { everyone: 0 })).ok).toBe(true);
  await b(`/meetings/${secret.id}`, "PATCH", { folderId: his });
  expect((await settled(secret.id)).translations).toEqual([]);
});

test("rules are checked, and belong to the person who made them", async () => {
  const id = await made(a("/rules", "POST", { name: "Old", body: old }));
  expect((await read<Rule[]>(b("/rules"))).some((r) => r.id === id)).toBe(false);
  expect((await b(`/rules/${id}`, "PATCH", { enabled: false })).status).toBe(404);
  expect((await b(`/rules/${id}`, "DELETE")).status).toBe(404);
  for (const body of [
    flow,
    { ...old, days: 1 },
    { ...old, days: 0 },
    { ...old, what: "all" },
    { ...flow, folder: "nowhere" },
    { ...flow, translate: "xx" },
    { ...old, what: "trash", folder: "x" },
    null,
  ])
    expect((await a("/rules", "POST", { name: "Bad", body })).ok).toBe(false);
  expect((await a(`/rules/${id}`, "DELETE")).status).toBe(204);
});

test("old records go to the trash, and from there for good, only where a rule says so", async () => {
  const me = await idOf(a),
    ben = await idOf(b),
    top = await made(a("/folders", "POST", { name: "Top" })),
    inner = await made(a("/folders", "POST", { name: "Inner", parentId: top }));
  const aged = await record(me, 31),
    young = await record(me, 29),
    starred = await record(me, 99),
    his = await record(ben, 99),
    nobody = await record(null, 99),
    deep = await record(me, 99, { folder: inner }),
    binned = await record(me, 99, { deleted: 40 }),
    fresh = await record(me, 99, { deleted: 2 });
  await env.FILES.put(`${binned}/audio`, "x");
  await b(`/meetings/${starred}/star`, "PUT");
  await sweep(env);
  expect(await Promise.all([aged, deep, binned].map(state))).toEqual(["kept", "kept", "trash"]);

  const inTop = await made(a("/rules", "POST", { name: "Top only", body: { ...old, folder: top } }));
  expect(await read(a("/rules/count", "POST", { body: { ...old, folder: top } }))).toEqual({ count: 1 });
  await sweep(env);
  expect(await Promise.all([aged, deep].map(state))).toEqual(["kept", "trash"]);
  // Taking something out of the trash gives it its full time again.
  await a(`/trash/${deep}/restore`, "POST");
  await sweep(env);
  expect(await state(deep)).toBe("kept");
  // Without its folder the rule stops, instead of taking everything.
  await a(`/folders/${top}`, "DELETE");
  await sweep(env);
  expect(await state(aged)).toBe("kept");
  await a(`/rules/${inTop}`, "DELETE");

  await made(a("/rules", "POST", { name: "All", body: old }));
  await made(a("/rules", "POST", { name: "Trash", body: { ...old, what: "trash" } }));
  await app.scheduled({} as ScheduledController, env);
  expect(await Promise.all([aged, young, starred, his, nobody, binned, fresh].map(state))).toEqual([
    "trash",
    "kept",
    "kept",
    "kept",
    "kept",
    "gone",
    "trash",
  ]);
  expect(await env.FILES.head(`${binned}/audio`)).toBeNull();
});

test("a rule from before accounts is counted on the records it will really take", async () => {
  await record(null, 99, { deleted: 40 });
  const id = crypto.randomUUID(),
    body: Sweep = { ...old, what: "trash" };
  await env.DB.prepare("INSERT INTO rules VALUES (?, 'Old', 0, ?, NULL, 0)")
    .bind(id, JSON.stringify(body))
    .run();
  const d = person("dan@example.com");
  expect(await read(d("/rules/count", "POST", { body }))).toEqual({ count: 0 });
  expect(await read(d("/rules/count", "POST", { body, id }))).toEqual({ count: 1 });
});
test("restoring wins over the nightly clean-up, or fails", async () => {
  const me = await idOf(a),
    id = await record(me, 99, { deleted: 40 }),
    cutoff = Date.now() - 30 * DAY;
  await a(`/trash/${id}/restore`, "POST");
  expect(await claim(env.DB, id, cutoff)).toBe(false);
  const late = await record(me, 99, { deleted: 40 });
  expect(await claim(env.DB, late, cutoff)).toBe(true);
  expect((await a(`/trash/${late}/restore`, "POST")).status).toBe(404);
});

test("analytics add up days as the person asking sees them", async () => {
  const c = person("cat@example.com"),
    me = await idOf(c);
  await record(me, 0);
  await record(me, 0);
  await record(me, 3);
  await record(me, 40);
  await env.DB.prepare(
    "INSERT INTO ai_usage (user_id, kind, input_tokens, output_tokens, created_at) VALUES (?1, 'ask', 10, 5, ?2), (?1, 'ask', 1, 1, ?2), (NULL, 'minutes', 9, 9, ?2)",
  )
    .bind(me, Date.now())
    .run();
  const mine = await read<Analytics>(c("/analytics?days=7&offset=540&mine=1"));
  expect(mine.today).toBe(Math.floor((Date.now() + 540 * 60_000) / DAY));
  expect(mine.days).toEqual([
    { day: mine.today - 3, records: 1, seconds: 60 },
    { day: mine.today, records: 2, seconds: 120 },
  ]);
  expect(mine.ai).toEqual([{ kind: "ask", requests: 2, tokens: 17 }]);
  const all = await read<Analytics>(c("/analytics?days=90&offset=0"));
  expect(all.days.reduce((n, d) => n + d.records, 0)).toBeGreaterThan(4);
  expect(all.ai.some((x) => x.kind === "minutes")).toBe(true);
  expect((await c("/analytics?days=8")).status).toBe(400);
  expect((await read<MeetingListItem[]>(c("/meetings?view=mine"))).length).toBe(4);
});
