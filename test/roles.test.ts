import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Analytics } from "../shared/analytics";
import type { Member, Session } from "../shared/accounts";
import { access, idOf, person, serveKeys, type Someone } from "./people";

beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());

const server = { ...access, ADMIN_EMAIL: "Boss@example.com" },
  boss = person("boss@example.com", server),
  ann = person("ann@example.com", server),
  bob = person("bob@example.com", server);
const status = async (who: Someone, path: string, method = "GET", body?: unknown) =>
  (await who(path, method, body)).status;
const admin = async (who: Someone) => ((await (await who("/session")).json()) as Session).admin;

test("the first admin comes from the server and hands out roles", async () => {
  const a = await idOf(ann),
    me = await idOf(boss);
  expect([await admin(boss), await admin(ann)]).toEqual([true, false]);
  expect(await status(boss, `/members/${a}/role`, "PUT", { role: "admin" })).toBe(204);
  expect(await admin(ann)).toBe(true);
  const list = (await (await ann("/members")).json()) as Member[];
  expect(list.find((m) => m.id === me)).toMatchObject({ role: "admin", fixed: true });
  expect(list.find((m) => m.id === a)).toMatchObject({ role: "admin", fixed: false });
  expect(await status(ann, `/members/${me}/role`, "PUT", { role: "member" })).toBe(403);
  expect(await status(boss, `/members/${a}/role`, "PUT", { role: "member" })).toBe(204);
  expect(await admin(ann)).toBe(false);
  expect(await status(boss, `/members/${a}/role`, "PUT", { role: "king" })).toBe(400);
  expect(await status(boss, "/members/nobody/role", "PUT", { role: "admin" })).toBe(404);
});
test("members cannot change the workspace or anybody's role", async () => {
  const b = await idOf(bob);
  for (const [path, method, body] of [
    ["/workspace", "PATCH", { name: "Mine" }],
    ["/workspace/logo", "PUT", new Uint8Array(3)],
    ["/workspace/logo", "DELETE"],
    ["/members", "GET"],
    [`/members/${b}/role`, "PUT", { role: "admin" }],
  ] as const)
    expect([path, method, await status(bob, path, method, body)]).toEqual([path, method, 403]);
  expect(await status(boss, "/workspace", "PATCH", { name: "Ours" })).toBe(204);
});
test("without a first admin everyone may change the workspace, as before", async () => {
  const cat = person("cat@example.com");
  expect(await admin(cat)).toBe(true);
  expect(await status(cat, "/workspace", "PATCH", { name: "Open" })).toBe(204);
});
test("only admins see how much each member uses", async () => {
  const seen = async (who: Someone, more = "") =>
      ((await (await who(`/analytics?days=7${more}`)).json()) as Analytics).members.map((m) => m.id),
    a = await idOf(ann),
    b = await idOf(bob);
  expect(await seen(bob)).toEqual([b]);
  expect(await seen(boss)).toEqual(expect.arrayContaining([a, b]));
  expect(await seen(boss, "&mine=1")).toEqual([await idOf(boss)]);
  expect(await seen(person("ann@example.com"))).toEqual([a]);
});
