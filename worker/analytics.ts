import { Hono } from "hono";
import { type Analytics, PERIODS } from "../shared/analytics";
import { ownerOf } from "./auth";
import { type App, bad } from "./http";

const DAY = 86_400_000;
export const analytics = new Hono<App>();
/** Only sums, so nobody learns from it what a colleague keeps private. Sums for each person are for admins. */
analytics.get("/analytics", async (c) => {
  const period = Number(c.req.query("days")), east = Number(c.req.query("offset") ?? 0), mine = c.req.query("mine") === "1", { DB } = c.env, me = ownerOf(c.var.user), all = Boolean(c.env.ADMIN_EMAIL) && c.var.user.admin && !mine;
  if (!(PERIODS as readonly number[]).includes(period) || !Number.isInteger(east) || Math.abs(east) > 900) throw bad("Unknown period.");
  const shift = east * 60_000, today = Math.floor((Date.now() + shift) / DAY), since = (today - period + 1) * DAY - shift;
  const [days, ai, people, members] = await DB.batch([
    DB.prepare("SELECT CAST((created_at + ?1) / 86400000 AS INTEGER) AS day, count(*) AS records, COALESCE(sum(duration), 0) AS seconds FROM meetings WHERE created_at >= ?2 AND status <> 'uploading' AND (NOT ?3 OR owner_id IS ?4) GROUP BY day ORDER BY day").bind(shift, since, Number(mine), me),
    DB.prepare("SELECT kind, count(*) AS requests, sum(input_tokens + output_tokens) AS tokens FROM ai_usage WHERE created_at >= ?1 AND (NOT ?2 OR user_id IS ?3) GROUP BY kind").bind(since, Number(mine), me),
    DB.prepare("SELECT count(*) AS n FROM users"),
    DB.prepare("SELECT id, created_at AS joined, (SELECT count(*) FROM meetings WHERE owner_id = users.id AND created_at >= ?2 AND status <> 'uploading') AS records, (SELECT COALESCE(sum(duration), 0) FROM meetings WHERE owner_id = users.id AND created_at >= ?2 AND status <> 'uploading') AS seconds FROM users WHERE id = ?1 OR (?3 AND email IS NOT NULL) ORDER BY seconds DESC, name COLLATE NOCASE").bind(me, since, Number(all)),
  ]);
  return c.json({ today, people: (people!.results[0] as { n: number }).n, members: members!.results, days: days!.results, ai: ai!.results } as Analytics);
});
