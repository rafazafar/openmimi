import { DurableObject } from "cloudflare:workers";
import { googleStates, type Online } from "../shared/runner";

export function dispatch(env: Env) {
  return env.DISPATCH.getByName("workspace");
}

// Only the paired admin and runner can use the short-lived Google session.
type Viewer = { viewer: true; id: string; key: string; instance: string; until: number };
function info(s: WebSocket): Online | Viewer {
  return s.deserializeAttachment();
}
function isRunner(s: WebSocket) {
  return s.readyState === 1 && !("viewer" in info(s));
}
export class Dispatch extends DurableObject<Env> {
  override async fetch(request: Request) {
    if (new URL(request.url).pathname === "/google") {
      const key = request.headers.get("key")!,
        instance = request.headers.get("instance")!;
      const peer = this.ctx
        .getWebSockets(key)
        .find((s) => isRunner(s) && s.deserializeAttachment().instance === instance);
      if (
        !peer ||
        !peer.deserializeAttachment().google ||
        this.ctx.getWebSockets("viewer:" + key + ":" + instance).some((s) => s.readyState === 1)
      )
        return new Response(null, { status: 409 });
      const pair = new WebSocketPair(),
        id = crypto.randomUUID();
      this.ctx.acceptWebSocket(pair[1], [key, "viewer:" + key + ":" + instance]);
      pair[1].serializeAttachment({
        viewer: true,
        key,
        instance,
        id,
        until: Date.now() + 600000,
      } satisfies Viewer);
      peer.send("google:" + id + ":open");
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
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
      .filter(isRunner)
      .map((s) => {
        const info = s.deserializeAttachment() as Online;
        for (const row of active)
          if (row.instance === info.instance && row.key_id === info.key)
            info.free[row.service] = Math.max(0, (info.capacity[row.service] ?? 0) - row.n);
        if (info.google && !["guest", "ready"].includes(info.google)) {
          info.capacity.meet = 0;
          info.free.meet = 0;
        }
        return info;
      });
  }
  revoke(key: string) {
    for (const s of this.ctx.getWebSockets(key)) s.close(4001, "Revoked");
  }
  async ring(message = "work", when = Date.now() + 60000) {
    for (const s of this.ctx.getWebSockets()) if (isRunner(s)) s.send(message);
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
    const data = info(s);
    if ("viewer" in data) this.forward(data, "close");
    else
      for (const v of this.ctx.getWebSockets("viewer:" + data.key + ":" + data.instance))
        v.close(1000, "Disconnected");
    s.close();
  }
  private forward(v: Viewer, message: string) {
    const peer = this.ctx
      .getWebSockets(v.key)
      .find((s) => isRunner(s) && s.deserializeAttachment().instance === v.instance);
    peer?.send("google:" + v.id + ":" + message);
  }
  override webSocketMessage(s: WebSocket, message: string | ArrayBuffer) {
    const data = info(s);
    if (typeof message !== "string") return s.close(1008);
    if ("viewer" in data) {
      if (Date.now() >= data.until || message.length > 2048 || !message.startsWith("{")) return s.close(1008);
      this.forward(data, message);
      return;
    }
    const status = googleStates.find((x) => message === "status:" + x);
    if (status && data.capacity.meet) {
      s.serializeAttachment({ ...data, google: status });
      return;
    }
    if (!message.startsWith("google:") || message.length > 600000) return s.close(1008);
    for (const v of this.ctx.getWebSockets("viewer:" + data.key + ":" + data.instance)) {
      const viewer = v.deserializeAttachment() as Viewer;
      const prefix = "google:" + viewer.id + ":";
      if (v.readyState !== 1 || !message.startsWith(prefix)) continue;
      const payload = message.slice(prefix.length);
      if (Date.now() >= viewer.until || payload === "close") v.close(1000);
      else v.send(payload);
    }
  }
}
