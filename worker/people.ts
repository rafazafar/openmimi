import * as queries from "./repositories/people";
import * as speakerPeople from "./repositories/speakerPeople";
import { Hono } from "hono";
import { isWritten } from "../shared/languages";
import {
  isRecordingPins,
  type Member,
  type Person,
  type Role,
  ROLES,
  type SpeakerPerson,
  type UserSettings,
} from "../shared/accounts";
import { isFirstAdmin } from "./auth";
import { log } from "./events";
import {
  adminOnly,
  type App,
  bad,
  changedOne,
  firstAdminSet,
  json,
  sendPicture,
  storePicture,
  text,
} from "./http";

/** What each personal choice may be. */
const SETTINGS: { [K in keyof Required<UserSettings>]: (v: unknown) => boolean } = {
  recordingPins: isRecordingPins,
  minutesLanguage: isWritten,
  autoTranslate: (v) => typeof v === "boolean",
  bilingualMinutes: (v) => typeof v === "boolean",
  live: (v) => typeof v === "boolean",
  mailReady: (v) => typeof v === "boolean",
  mailShared: (v) => typeof v === "boolean",
  mailComments: (v) => typeof v === "boolean",
  mailLanguage: (v) => v === "en" || v === "ja",
  favorites: (v) =>
    Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === "string" && x.length <= 80),
};
const pictureKey = (id: string) => `users/${id}/picture`;

/** The people who have signed in, and what each of them chose for themselves. */
export const people = new Hono<App>()
  .get("/people", async (c) =>
    c.json(c.var.user.personal ? (await queries.directory(c.env.DB).all<Person>()).results : []),
  )
  .get("/members", adminOnly, async (c) => {
    const { results } = await queries.members(c.env.DB).all<Omit<Member, "fixed">>();
    return c.json(
      results.map((m): Member => {
        const fixed = isFirstAdmin(c.env, m.email);
        return { ...m, role: fixed ? "admin" : m.role, fixed };
      }),
    );
  })
  .delete("/members/:id", adminOnly, firstAdminSet, async (c) => {
    const id = c.req.param("id"),
      me = c.var.user,
      { DB, FILES } = c.env;
    if (!me.personal || me.id === id) throw bad("You cannot delete your own account.", 403);
    const email = await queries.email(DB, id).first<string>("email");
    if (!email) throw bad("Not found.", 404);
    if (isFirstAdmin(c.env, email)) throw bad("This admin is set on the server.", 403);
    const [, , deleted] = await queries.deleteMember(DB, id, me.id);
    if (!deleted!.meta.changes)
      throw bad("Wait for uploads to finish. Transfer all records and folders in Settings > Resources.", 409);
    await log(DB, me, { action: "deleteMember" }, { kind: "person", id });
    await FILES.delete(pictureKey(id));
    return c.body(null, 204);
  })
  .put("/members/:id/role", adminOnly, async (c) => {
    const { role } = await json(c),
      id = c.req.param("id"),
      { DB } = c.env;
    if (typeof role !== "string" || !(ROLES as readonly unknown[]).includes(role)) throw bad("Unknown role.");
    if (!c.env.ADMIN_EMAIL) throw bad("Set ADMIN_EMAIL on the server first.", 503);
    if (isFirstAdmin(c.env, await queries.email(DB, id).first<string>("email")))
      throw bad("This admin is set on the server.", 403);
    changedOne(await queries.setRole(DB, role, id).run());
    await log(DB, c.var.user, { action: "role", role: role as Role }, { kind: "person", id });
    return c.body(null, 204);
  })
  .patch("/me", async (c) => {
    const b = await json(c),
      { id, personal } = c.var.user,
      name = b.name === undefined ? null : text(b.name, "Name", 60);
    if (name && !personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    // Each choice is changed on its own, so two open tabs do not undo each other. null goes back to the default.
    const change = Object.entries(SETTINGS).flatMap(([k, ok]) =>
      b[k] === undefined ? [] : [[k, ok(b[k]) || b[k] === null] as const],
    );
    if (change.some(([, ok]) => !ok)) throw bad("Unknown setting.");
    await queries
      .profile(c.env.DB, name, JSON.stringify(Object.fromEntries(change.map(([k]) => [k, b[k]]))), id)
      .run();
    return c.body(null, 204);
  })
  .put("/me/picture", async (c) => {
    const { id, personal } = c.var.user;
    if (!personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    await storePicture(c, pictureKey(id));
    await queries.picture(c.env.DB, Date.now(), id).run();
    return c.body(null, 204);
  })
  .delete("/me/picture", async (c) => {
    await queries.clearPicture(c.env.DB, c.var.user.id).run();
    await c.env.FILES.delete(pictureKey(c.var.user.id));
    return c.body(null, 204);
  })
  .get("/people/:id/picture", (c) => sendPicture(c, pictureKey(c.req.param("id"))))
  .get("/speaker-people", async (c) =>
    c.json((await speakerPeople.list(c.env.DB).all<SpeakerPerson>()).results),
  )
  .post("/speaker-people", async (c) => {
    const name = text((await json(c)).name, "Name", 80),
      existing = await speakerPeople.findByName(c.env.DB, name).first<{ id: string; name: string }>();
    if (existing) return c.json(existing, 200);
    const id = crypto.randomUUID();
    await speakerPeople.insert(c.env.DB, id, name, Date.now()).run();
    return c.json({ id, name }, 201);
  })
  .patch("/speaker-people/:id", async (c) => {
    const id = c.req.param("id"),
      name = text((await json(c)).name, "Name", 80),
      duplicate = await speakerPeople.findByName(c.env.DB, name).first<{ id: string }>();
    if (duplicate && duplicate.id !== id) throw bad("A person with that name already exists.", 409);
    changedOne(await speakerPeople.rename(c.env.DB, id, name, Date.now()));
    return c.body(null, 204);
  })
  .delete("/speaker-people/:id", async (c) => {
    changedOne(await speakerPeople.remove(c.env.DB, c.req.param("id")).run());
    return c.body(null, 204);
  });
