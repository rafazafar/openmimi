import { DurableObject } from "cloudflare:workers";
import type { Online } from "../shared/runner";

export function dispatch(env: Env) {
  return env.DISPATCH.getByName("workspace");
}

// Sockets only carry notifications. Every write still checks D1.
export class Dispatch extends DurableObject<Env> {
  override async fetch(request: Request) {
    const info = JSON.parse(request.headers.get("runner")!) as Online;
    if (!(await this.env.DB.prepare("SELECT 1 FROM runner_keys WHERE id=?").bind(info.key).first()))
      return new Response(null, { status: 401 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [info.key]);
    pair[1].serializeAttachment(info);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  async online() {
    const active = (
      await this.env.DB.prepare(
        "SELECT key_id,instance,service,count(*) AS n FROM jobs WHERE state='running' AND lease>? GROUP BY key_id,instance,service",
      )
        .bind(Date.now())
        .all<{ key_id: string; instance: string; service: keyof Online["free"]; n: number }>()
    ).results;
    return this.ctx
      .getWebSockets()
      .filter((s) => s.readyState === 1)
      .map((s) => {
        const info = s.deserializeAttachment() as Online;
        for (const row of active)
          if (row.instance === info.instance && row.key_id === info.key)
            info.free[row.service] = Math.max(0, (info.capacity[row.service] ?? 0) - row.n);
        return info;
      });
  }
  revoke(key: string) {
    for (const s of this.ctx.getWebSockets(key)) s.close(4001, "Revoked");
  }
  async ring(message = "work", when = Date.now() + 60000) {
    for (const s of this.ctx.getWebSockets()) if (s.readyState === 1) s.send(message);
    await this.schedule(when);
  }
  async schedule(when: number) {
    const alarm = await this.ctx.storage.getAlarm();
    if (!alarm || alarm > when) await this.ctx.storage.setAlarm(when);
  }
  override async alarm() {
    const now = Date.now(),
      db = this.env.DB;
    // Give replacements one lease period to rejoin. Save partial calls even if only a finisher returns.
    await db.batch([
      db
        .prepare(
          `UPDATE jobs SET state='done' WHERE service!='finish' AND
        ((state='running' AND lease<=?) OR (state='waiting' AND due<=?)) AND EXISTS(SELECT 1 FROM runner_pieces WHERE job=jobs.id)`,
        )
        .bind(now - 60000, now - 120000),
      db
        .prepare(
          `UPDATE jobs SET state='failed',failure='no-runner' WHERE service!='finish' AND
        ((state='running' AND lease<=?) OR (state='waiting' AND due<=?))`,
        )
        .bind(now - 60000, now - 120000),
      db.prepare(
        "UPDATE meetings SET status='failed',error='no-runner' WHERE status='uploading' AND id IN (SELECT meeting FROM jobs WHERE state='failed' AND failure='no-runner')",
      ),
    ]);
    const next = await db
      .prepare(
        `SELECT min(CASE WHEN state='running' THEN lease ELSE due END) AS at FROM jobs WHERE state IN ('running','waiting')`,
      )
      .first<number>("at");
    if (next != null) {
      if (next <= now) await this.ring("work", now + 15000);
      else await this.schedule(next);
    }
  }
  override webSocketClose(s: WebSocket) {
    s.close();
  }
  override webSocketMessage(s: WebSocket) {
    s.close(1008, "Receive only");
  }
}
