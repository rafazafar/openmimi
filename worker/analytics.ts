import * as queries from "./repositories/analytics";
import { Hono } from "hono";
import { type Analytics, PERIODS } from "../shared/analytics";
import { ownerOf } from "./auth";
import { type App, bad } from "./http";

const DAY = 86_400_000;
export const analytics = new Hono<App>();
/** Only sums, so nobody learns from it what a colleague keeps private. Sums for each person are for admins. */
analytics.get("/analytics", async (c) => {
  const period = Number(c.req.query("days")),
    east = Number(c.req.query("offset") ?? 0),
    mine = c.req.query("mine") === "1",
    { DB } = c.env,
    me = ownerOf(c.var.user),
    all = Boolean(c.env.ADMIN_EMAIL) && c.var.user.admin && !mine;
  if (!(PERIODS as readonly number[]).includes(period) || !Number.isInteger(east) || Math.abs(east) > 900)
    throw bad("Unknown period.");
  const shift = east * 60_000,
    today = Math.floor((Date.now() + shift) / DAY),
    since = (today - period + 1) * DAY - shift;
  const [days, ai, people, members] = await DB.batch([
    queries.daily(DB, shift, since, Number(mine), me),
    queries.usage(DB, since, Number(mine), me),
    queries.people(DB),
    queries.members(DB, me, since, Number(all)),
  ]);
  return c.json({
    today,
    people: (people!.results[0] as { n: number }).n,
    members: members!.results,
    days: days!.results,
    ai: ai!.results,
  } as Analytics);
});
