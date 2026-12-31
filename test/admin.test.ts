import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { type Event, EVENT_DAYS } from "../shared/events";
import type { Resources } from "../shared/resources";
import type { Folder } from "../shared/library";
import type { PublicLink } from "../shared/sharing";
import app from "../worker/index";
import { sweep } from "../worker/rules";
import { access, idOf, person, serveKeys, type Someone } from "./people";

beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());

const server = { ...access, ADMIN_EMAIL: "boss@example.com" },
  someone = (name: string) => person(`${name}@example.com`, server),
  boss = someone("boss");
const status = async (who: Someone, path: string, method = "GET", body?: unknown) =>
  (await who(path, method, body)).status;
async function record(
  owner: Someone,
  more: {
    everyone?: number;
    folder?: string;
    size?: number;
    state?: string;
    deletedAt?: number;
    createdAt?: number;
  } = {},
) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO meetings (id, filename, title, language, status, content_type, size, created_at, owner_id, everyone, folder_id, deleted_at) VALUES (?, 'talk.mp3', ?, 'en', ?, 'audio/mpeg', ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      id,
      `Title ${id}`,
      more.state ?? "ready",
      more.size ?? 1,
      more.createdAt ?? Date.now(),
      await idOf(owner),
      more.everyone ?? 2,
      more.folder ?? null,
      more.deletedAt ?? null,
    )
    .run();
  return id;
}
const folder = async (who: Someone, hidden = false) =>
  (
    (await (await who("/folders", "POST", { name: "Plans", parentId: null, private: hidden })).json()) as {
      id: string;
    }
  ).id;
const owned = async (who: Someone) => {
  const id = await idOf(who);
  return ((await (await boss("/resources")).json()) as Resources).people.find((p) => p.id === id);
};
const transfer = async (who: Someone, from: Someone, to: Someone, keep = false) =>
  who("/resources/transfer", "POST", { from: await idOf(from), to: await idOf(to), keep });
const log = async (query = "") =>
  (await (await boss(`/events${query}`)).json()) as { events: Event[]; more: boolean };
const about = async (id: string) => (await log("?limit=500")).events.filter((e) => e.target?.id === id);
const did = async (id: string) => (await about(id)).map((e) => e.what.action).reverse();

test("totals show what each person owns, trash apart and unfinished uploads left out", async () => {
  const ann = someone("ann1");
  await record(ann, { size: 10 });
  await record(ann, { size: 20, everyone: 0 });
  await record(ann, { size: 5, deletedAt: Date.now() });
  await record(ann, { size: 100, state: "uploading" });
  await folder(ann);
  expect(await owned(ann)).toEqual({ id: await idOf(ann), records: 2, trash: 1, folders: 1, bytes: 35 });
});

test("a transfer hands over private records, folders and the trash, and closes them to the old owner", async () => {
  const ann = someone("ann2"),
    bob = someone("bob2"),
    cat = someone("cat2"),
    hidden = await folder(ann, true);
  const secret = await record(ann, { everyone: 0 }),
    inside = await record(ann, { folder: hidden }),
    trashed = await record(ann, { everyone: 0, deletedAt: Date.now() - 5000 }),
    sending = await record(ann, { everyone: 0, state: "uploading" });
  expect(await status(bob, `/meetings/${secret}`)).toBe(404);
  const done = await transfer(boss, ann, bob);
  expect([done.status, await done.json()]).toEqual([200, { records: 3, folders: 1 }]);
  for (const id of [secret, inside])
    expect([
      await status(bob, `/meetings/${id}`),
      await status(ann, `/meetings/${id}`),
      await status(cat, `/meetings/${id}`),
      await status(boss, `/meetings/${id}`),
    ]).toEqual([200, 404, 404, 404]);
  expect(await status(bob, `/trash/${trashed}/restore`, "POST")).toBe(204);
  expect(await status(ann, `/meetings/${sending}`)).toBe(200);
  expect(await owned(ann)).toMatchObject({ records: 0, trash: 0, folders: 0 });
  expect((await about(await idOf(ann)))[0]).toMatchObject({
    userId: await idOf(boss),
    what: { action: "transfer", to: await idOf(bob), records: 3, folders: 1, kept: false },
  });
  expect((await transfer(boss, ann, bob)).status).toBe(409);
});

test("the old owner keeps editing when asked to, until the records move on", async () => {
  const ann = someone("ann3"),
    bob = someone("bob3"),
    cat = someone("cat3"),
    secret = await record(ann, { everyone: 0 }),
    hidden = await folder(ann, true);
  expect((await transfer(boss, ann, bob, true)).status).toBe(200);
  expect(await status(ann, `/meetings/${secret}`, "PATCH", { title: "Still mine to edit" })).toBe(204);
  expect(((await (await ann("/folders")).json()) as Folder[]).find((f) => f.id === hidden)).toMatchObject({
    level: 2,
    given: true,
  });
  // Bob had been given nothing by name, so nothing lets him back in afterwards.
  expect((await transfer(boss, bob, cat)).status).toBe(200);
  expect([await status(bob, `/meetings/${secret}`), await status(cat, `/meetings/${secret}`)]).toEqual([
    404, 200,
  ]);
});

test("the new owner's deletion rules do not take old records the same night", async () => {
  const ann = someone("ann4"),
    bob = someone("bob4"),
    day = 86_400_000,
    old = await record(ann, { createdAt: Date.now() - 100 * day }),
    trashed = await record(ann, { deletedAt: Date.now() - 100 * day });
  for (const what of ["records", "trash"])
    expect(
      await status(bob, "/rules", "POST", {
        name: what,
        body: { kind: "sweep", what, days: 30, folder: null },
      }),
    ).toBe(201);
  await transfer(boss, ann, bob);
  await sweep(server);
  const left = (
    await env.DB.prepare("SELECT id, deleted_at IS NOT NULL AS gone FROM meetings WHERE id IN (?, ?)")
      .bind(old, trashed)
      .all<{ id: string; gone: number }>()
  ).results;
  expect(Object.fromEntries(left.map((m) => [m.id, m.gone]))).toEqual({ [old]: 0, [trashed]: 1 });
});

test("only admins transfer, never to themselves, and only between real accounts", async () => {
  const ann = someone("ann5"),
    bob = someone("bob5"),
    secret = await record(ann, { everyone: 0 }),
    a = await idOf(ann),
    b = await idOf(bob);
  expect([
    (await transfer(bob, ann, bob)).status,
    await status(bob, "/resources"),
    await status(bob, "/events"),
  ]).toEqual([403, 403, 403]);
  expect((await transfer(boss, ann, boss)).status).toBe(403);
  for (const [body, code] of [
    [{ from: a, to: a, keep: false }, 400],
    [{ from: a, to: b }, 400],
    [{ from: a, to: "nobody", keep: false }, 404],
    [{ from: "everyone", to: b, keep: false }, 404],
  ] as const)
    expect([body, await status(boss, "/resources/transfer", "POST", body)]).toEqual([body, code]);
  expect(await status(ann, `/meetings/${secret}`)).toBe(200);
  // Without a first admin everybody counts as an admin, so nobody may.
  const loose = person("ann5@example.com");
  expect([
    await status(loose, "/resources"),
    await status(loose, "/events"),
    (await transfer(loose, bob, ann)).status,
  ]).toEqual([503, 503, 503]);
});

test("the log tells who opened, copied, shared and deleted a record", async () => {
  const ann = someone("ann6"),
    bob = someone("bob6"),
    id = await record(ann),
    b = await idOf(bob);
  await ann(`/meetings/${id}`);
  expect(await about(id)).toEqual([]);
  await bob(`/meetings/${id}`);
  await bob(`/meetings/${id}`);
  expect(await did(id)).toEqual(["view"]);
  expect(await status(bob, `/meetings/${id}/exports`, "POST", { format: "srt" })).toBe(204);
  expect(await status(bob, `/meetings/${id}/exports`, "POST", { format: "exe" })).toBe(400);
  await ann(`/meetings/${id}/sharing`, "PATCH", { everyone: 1 });
  await ann(`/meetings/${id}/sharing/${b}`, "PUT", { level: 1 });
  expect(await status(bob, `/meetings/${id}/exports`, "POST", { format: "copy" })).toBe(204);
  // Nothing changes here, so nothing is written down.
  await ann(`/meetings/${id}/sharing`, "PATCH", { everyone: 1 });
  await ann(`/meetings/${id}/sharing/${b}`, "PUT", { level: 1 });
  await ann(`/meetings/${id}/sharing/nobody`, "PUT", { level: 0 });
  await ann(`/meetings/${id}`, "DELETE");
  await ann(`/trash/${id}/restore`, "POST");
  await ann(`/meetings/${id}`, "DELETE");
  await ann(`/trash/${id}`, "DELETE");
  const all = await about(id);
  expect(all.map((e) => e.what.action).reverse()).toEqual([
    "view",
    "export",
    "share",
    "share",
    "export",
    "trash",
    "restore",
    "trash",
    "delete",
  ]);
  expect(all[0]).toMatchObject({
    target: { name: null, state: "gone" },
    what: { action: "delete", name: `Title ${id}` },
  });
  expect((await log(`?user=${b}&group=export`)).events.map((e) => e.what)).toEqual([
    { action: "export", format: "copy" },
    { action: "export", format: "srt" },
  ]);
});

test("downloading a recording names the file after the record and is logged once", async () => {
  const ann = someone("ann12"),
    bob = someone("bob12"),
    id = await record(ann);
  await env.DB.prepare("UPDATE meetings SET title = '定例: 7/9', filename = 'raw.M4A' WHERE id = ?")
    .bind(id)
    .run();
  await env.FILES.put(`${id}/audio`, "sound", { httpMetadata: { contentType: "audio/mp4" } });
  const played = await bob(`/meetings/${id}/audio`);
  expect([
    new TextDecoder().decode(await played.arrayBuffer()),
    played.headers.get("content-disposition"),
  ]).toEqual(["sound", null]);
  expect(await did(id)).toEqual([]);
  for (let i = 0; i < 2; i++) {
    const res = await bob(`/meetings/${id}/audio?download`);
    expect([
      new TextDecoder().decode(await res.arrayBuffer()),
      res.headers.get("content-disposition"),
    ]).toEqual(["sound", `attachment; filename*=UTF-8''${encodeURIComponent("定例- 7-9.m4a")}`]);
  }
  expect((await about(id)).map((e) => e.what)).toEqual([{ action: "export", format: "media" }]);
  await env.DB.prepare("UPDATE meetings SET title = 'Talk.mp4', filename = 'A video' WHERE id = ?")
    .bind(id)
    .run();
  await env.FILES.put(`${id}/audio`, "film", { httpMetadata: { contentType: "video/mp4" } });
  const film = await bob(`/meetings/${id}/audio?download`);
  await film.arrayBuffer();
  expect(film.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''Talk.mp4");
});

test("the log keeps the names of private things private", async () => {
  const ann = someone("ann7"),
    bob = someone("bob7"),
    secret = await record(ann, { everyone: 0 }),
    hidden = await folder(ann, true),
    inside = await record(ann, { folder: hidden });
  for (const id of [secret, inside]) {
    await ann(`/meetings/${id}/sharing/${await idOf(bob)}`, "PUT", { level: 1 });
    expect((await about(id))[0]!.target).toMatchObject({ name: null, state: "hidden" });
  }
  for (const id of [secret, inside]) {
    await ann(`/meetings/${id}`, "DELETE");
    await ann(`/trash/${id}`, "DELETE");
  }
  await ann(`/folders/${hidden}`, "DELETE");
  for (const id of [secret, inside, hidden])
    expect((await about(id))[0]!.what).toEqual({
      action: "delete",
      name: null,
      ...(id === hidden && { project: true }),
    });
  expect(JSON.stringify(await log("?limit=500"))).not.toContain(`Title ${secret}`);
});

test("public links, visits, roles and settings are written down", async () => {
  const ann = someone("ann8"),
    id = await record(ann),
    a = await idOf(ann);
  await boss("/workspace", "PATCH", { publicLinks: true });
  await boss("/workspace", "PATCH", { publicLinks: true });
  expect((await log("?group=admin")).events[0]!.what).toEqual({
    action: "setting",
    key: "publicLinks",
    value: true,
  });
  const { path } = (await (await ann(`/meetings/${id}/public`, "PUT", {})).json()) as PublicLink;
  await ann(`/meetings/${id}/public`, "PUT", { days: 7 });
  await app.request(`https://mimi.test${path}/data`, {}, access);
  await ann(`/meetings/${id}/public`, "DELETE");
  await ann(`/meetings/${id}/public`, "DELETE");
  expect(
    (await about(id)).reverse().map((e) => [e.userId, "state" in e.what ? e.what.state : e.what.action]),
  ).toEqual([
    [a, "made"],
    [a, "changed"],
    [null, "visit"],
    [a, "removed"],
  ]);
  await boss(`/members/${a}/role`, "PUT", { role: "admin" });
  expect((await about(a))[0]!.what).toEqual({ action: "role", role: "admin" });
});

test("the log comes in pages, and forgets after a year", async () => {
  const ann = someone("ann9"),
    a = await idOf(ann),
    long = Date.now() - (EVENT_DAYS + 1) * 86_400_000;
  await env.DB.batch(
    [long, Date.now(), Date.now(), Date.now()].map((at, i) =>
      env.DB.prepare(
        "INSERT INTO events (at, user_id, action, kind, target_id, detail) VALUES (?, ?, 'view', 'meeting', ?, '{}')",
      ).bind(at, a, `m${i}`),
    ),
  );
  const first = await log(`?user=${a}&limit=3`),
    next = await log(`?user=${a}&limit=3&before=${first.events.at(-1)!.id}`);
  expect([
    first.events.map((e) => e.target!.id),
    first.more,
    next.events.map((e) => e.target!.id),
    next.more,
  ]).toEqual([["m3", "m2", "m1"], true, ["m0"], false]);
  await sweep(server);
  expect((await log(`?user=${a}`)).events).toHaveLength(3);
  for (const bad of ["?limit=0", "?limit=501", "?group=toString", "?before=x"])
    expect([bad, await status(boss, `/events${bad}`)]).toEqual([bad, 400]);
});

test("records taken by a deletion rule are logged without a person", async () => {
  const ann = someone("ann10"),
    id = await record(ann, { createdAt: Date.now() - 100 * 86_400_000 });
  await ann("/rules", "POST", {
    name: "old",
    body: { kind: "sweep", what: "records", days: 30, folder: null },
  });
  await sweep(server);
  expect((await about(id)).map((e) => [e.userId, e.what.action])).toEqual([[null, "trash"]]);
});

test("the log says when a record is in the trash, and when somebody takes an attachment", async () => {
  const ann = someone("ann11"),
    bob = someone("bob11"),
    id = await record(ann),
    item = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO attachments (id, meeting_id, name, type, size, created_at) VALUES (?, ?, 'plan.pdf', 'application/pdf', 4, 0)",
  )
    .bind(item, id)
    .run();
  await env.FILES.put(`${id}/files/${item}`, "plan");
  await (await bob(`/meetings/${id}/attachments/${item}`)).arrayBuffer();
  expect((await about(id))[0]).toMatchObject({
    target: { state: "open" },
    what: { action: "export", format: "file" },
  });
  await ann(`/meetings/${id}`, "DELETE");
  expect((await about(id)).map((e) => e.target!.state)).toEqual(["trashed", "trashed"]);
});

test("only a configured admin can delete another account and the server admin is protected", async () => {
  const member = someone("departing"),
    other = someone("other-admin"),
    id = await idOf(member),
    path = `/members/${id}`,
    first = await idOf(boss);
  expect(await status(member, path, "DELETE")).toBe(403);
  expect(await status(person("unconfigured@example.com"), path, "DELETE")).toBe(503);
  await boss(`/members/${await idOf(other)}/role`, "PUT", { role: "admin" });
  expect(await status(other, `/members/${first}`, "DELETE")).toBe(403);
  expect(await status(other, `/members/${await idOf(other)}`, "DELETE")).toBe(403);
  expect(await status(other, "/members/everyone", "DELETE")).toBe(404);
  await boss(`${path}/role`, "PUT", { role: "admin" });
  await env.FILES.put(`users/${id}/picture`, "picture");
  expect(await status(other, path, "DELETE")).toBe(204);
  expect(await env.FILES.head(`users/${id}/picture`)).toBeNull();
  expect(await status(other, path, "DELETE")).toBe(404);
  expect(await did(id)).toContain("deleteMember");
  expect(await (await boss("/members")).text()).not.toContain(id);
  expect(await idOf(member)).not.toBe(id);
  expect(await status(member, "/members")).toBe(403);
});

test("deletion requires transfer of folders and records, including trash, and waits for uploads", async () => {
  const owner = someone("leaving"),
    next = someone("successor"),
    id = await idOf(owner),
    path = `/members/${id}`;
  await folder(owner);
  expect(await status(boss, path, "DELETE")).toBe(409);
  expect((await transfer(boss, owner, next)).status).toBe(200);
  const meeting = await record(owner, { deletedAt: Date.now() });
  expect(await status(boss, path, "DELETE")).toBe(409);
  expect((await transfer(boss, owner, next)).status).toBe(200);
  await env.DB.prepare(
    "INSERT INTO public_links (token, meeting_id, media, created_by, created_at) VALUES (?, ?, 0, ?, 1)",
  )
    .bind("shared-link", meeting, id)
    .run();
  expect(await status(boss, path, "DELETE")).toBe(204);
  expect(
    await env.DB.prepare("SELECT owner_id FROM meetings WHERE id = ?").bind(meeting).first("owner_id"),
  ).toBe(await idOf(next));
  expect(
    await env.DB.prepare("SELECT created_by FROM public_links WHERE meeting_id = ?").bind(meeting).first(),
  ).toEqual({ created_by: null });
  const uploader = someone("uploading");
  await record(uploader, { state: "uploading" });
  expect(await status(boss, `/members/${await idOf(uploader)}`, "DELETE")).toBe(409);
});
