import { Hono } from "hono";
import type { Person } from "../shared/types";
import { type App, bad, json, sendPicture, storePicture, text } from "./http";

const pictureKey = (id: string) => `users/${id}/picture`;

/** The people who have signed in, and what each of them chose for themselves. */
export const people = new Hono<App>()
  .get("/people", async (c) => c.json(c.var.user.personal ? (await c.env.DB.prepare("SELECT id, name, email, picture FROM users WHERE email IS NOT NULL ORDER BY name COLLATE NOCASE").all<Person>()).results : []))
  .patch("/me", async (c) => {
    const name = text((await json(c)).name, "Name", 60);
    if (!c.var.user.personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    await c.env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, c.var.user.id).run();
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
