import { Hono } from "hono";
import { isWritten } from "../shared/languages";
import type { Person, UserSettings } from "../shared/types";
import { type App, bad, json, sendPicture, storePicture, text } from "./http";

/** What each personal choice may be. */
const SETTINGS: { [K in keyof Required<UserSettings>]: (v: unknown) => boolean } = {
  minutesLanguage: isWritten,
  live: (v) => typeof v === "boolean",
  favorites: (v) => Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === "string" && x.length <= 80),
};
const pictureKey = (id: string) => `users/${id}/picture`;

/** The people who have signed in, and what each of them chose for themselves. */
export const people = new Hono<App>()
  .get("/people", async (c) => c.json(c.var.user.personal ? (await c.env.DB.prepare("SELECT id, name, email, picture FROM users WHERE email IS NOT NULL ORDER BY name COLLATE NOCASE").all<Person>()).results : []))
  .patch("/me", async (c) => {
    const b = await json(c), { id, personal } = c.var.user, name = b.name === undefined ? null : text(b.name, "Name", 60);
    if (name && !personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    // Each choice is changed on its own, so two open tabs do not undo each other. null goes back to the default.
    const change = Object.entries(SETTINGS).flatMap(([k, ok]) => (b[k] === undefined ? [] : [[k, ok(b[k]) || b[k] === null] as const]));
    if (change.some(([, ok]) => !ok)) throw bad("Unknown setting.");
    await c.env.DB.prepare("UPDATE users SET name = COALESCE(?, name), settings = json_patch(settings, ?) WHERE id = ?").bind(name, JSON.stringify(Object.fromEntries(change.map(([k]) => [k, b[k]]))), id).run();
    return c.body(null, 204);
  })
  .put("/me/picture", async (c) => {
    const { id, personal } = c.var.user;
    if (!personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    await storePicture(c, pictureKey(id));
    await c.env.DB.prepare("UPDATE users SET picture = ? WHERE id = ?").bind(Date.now(), id).run();
    return c.body(null, 204);
  })
  .delete("/me/picture", async (c) => {
    await c.env.DB.prepare("UPDATE users SET picture = NULL WHERE id = ?").bind(c.var.user.id).run();
    await c.env.FILES.delete(pictureKey(c.var.user.id));
    return c.body(null, 204);
  })
  .get("/people/:id/picture", (c) => sendPicture(c, pictureKey(c.req.param("id"))));
