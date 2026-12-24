import * as queries from "./repositories/resources";
import { Hono } from "hono";
import type { Owned, Resources } from "../shared/resources";
import { entry } from "./events";
import { adminOnly, type App, bad, firstAdminSet, json, text } from "./http";

export const resources = new Hono<App>();
resources.use("/resources/*", adminOnly, firstAdminSet, async (c, next) => {
  if (!c.var.user.personal) throw bad("Personal accounts need Cloudflare Access.", 403);
  await next();
});

/** Only sums. An admin does not learn what a colleague keeps private. */
resources.get("/resources", async (c) => {
  const { results } = await queries.usage(c.env.DB).all<Owned & { id: string | null }>();
  const { id: _, ...unowned } = results.find((x) => x.id === null)!;
  return c.json<Resources>({
    people: results.filter((x): x is Owned & { id: string } => x.id !== null),
    unowned,
  });
});

/** Makes one person the owner of everything another one owns. */
resources.post("/resources/transfer", async (c) => {
  const b = await json(c),
    from = text(b.from, "Person", 80),
    to = text(b.to, "Person", 80),
    { DB } = c.env,
    me = c.var.user,
    now = Date.now();
  if (typeof b.keep !== "boolean") throw bad("Unknown setting.");
  if (from === to) throw bad("Choose two different people.");
  // Owning a record opens it, and being an admin is not a reason to read what others keep private.
  if (to === me.id) throw bad("Another admin has to transfer records to you.", 403);
  const { results } = await queries.accounts(DB, from, to).all();
  if (results.length < 2) throw bad("This person does not exist.", 404);
  // An upload that is still running stays with the person sending it.
  const n = await queries.owned(DB, from).first<{ records: number; folders: number }>();
  if (!n?.records && !n?.folders) throw bad("There is nothing to transfer.", 409);
  await DB.batch([
    ...queries.transferGrants(DB, from, to, b.keep, now),
    // Their age starts again, so the deletion rules of the new owner do not take them the same night.
    queries.moveMeetings(DB, from, to, now),
    queries.moveFolders(DB, from, to),
    entry(DB, me, { action: "transfer", to, ...n, kept: b.keep }, { kind: "person", id: from }),
  ]);
  return c.json(n);
});
