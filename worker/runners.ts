import * as repo from "./repositories/runners";
import { Hono } from "hono";
import { PROTOCOL, services, meetLink, type Slots, type Call } from "../shared/runner";
import { isLanguage } from "../shared/meetings";
import { adminOnly, firstAdminSet, bad, json, text, type App } from "./http";
import { dispatch } from "./dispatch";
import { enqueue, jobRoutes, stop, type RunnerApp } from "./jobs";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const hash = async (secret: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))));
export const runners = new Hono<App>();
runners.get("/runners/:key/:instance/google", adminOnly, firstAdminSet, async (c) => {
  if (c.req.header("upgrade") !== "websocket" || c.req.header("origin") !== new URL(c.req.url).origin)
    throw bad("Invalid origin.", 403);
  const { key, instance } = c.req.param();
  if (!/^[a-z0-9-]{36}$/.test(key) || !/^[a-zA-Z0-9_-]{1,80}$/.test(instance)) throw bad("Invalid runner.");
  const response = await dispatch(c.env).fetch("https://dispatch/google", {
    headers: { Upgrade: "websocket", key, instance },
  });
  return response.webSocket
    ? new Response(null, { status: 101, webSocket: response.webSocket })
    : new Response(null, { status: response.status });
});
runners.get("/runners/meet", async (c) => {
  const online = await dispatch(c.env).online();
  const status = online.some((r) => r.free.meet)
    ? "available"
    : online.some((r) => r.google === "expired" || r.google === "error")
      ? "signin"
      : online.some((r) => r.capacity.meet || r.google === "connecting" || r.google === "checking")
        ? "busy"
        : "missing";
  return c.json({ status });
});
runners.get("/runners", adminOnly, async (c) => {
  const keys = await repo.keys(c.env.DB).all();
  return c.json({ keys: keys.results, online: await dispatch(c.env).online() });
});
runners.post("/runners", adminOnly, async (c) => {
  const name = text((await json(c)).name, "Name", 80),
    id = crypto.randomUUID(),
    secret = "omr_" + hex(crypto.getRandomValues(new Uint8Array(32)));
  await repo
    .createKey(c.env.DB)
    .bind(id, name, await hash(secret), c.var.user.id)
    .run();
  c.header("Cache-Control", "no-store");
  return c.json({ id, secret });
});
runners.delete("/runners/:id", adminOnly, async (c) => {
  const id = c.req.param("id");
  await repo.revokeKey(c.env.DB).bind(id).run();
  await dispatch(c.env).revoke(id);
  return c.body(null, 204);
});
runners.post("/bots", async (c) => {
  const b = await json(c),
    url = meetLink(String(b.url));
  let call: Call;
  if (url) call = { service: "meet", url, locale: b.locale === "ja" ? "ja" : "en" };
  else if (
    c.var.user.admin &&
    Number.isInteger(b.seconds) &&
    Number(b.seconds) > 0 &&
    Number(b.seconds) <= 3600
  )
    call = { service: "test", seconds: Number(b.seconds) };
  else throw bad("Use a Google Meet link.");
  return c.json({
    id: await enqueue(
      c.env,
      c.var.user,
      call,
      b.folder,
      b.event,
      isLanguage(b.language) ? b.language : "auto",
    ),
  });
});
runners.post("/bots/:id/stop", async (c) => {
  await stop(c.env, c.req.param("id"), c.var.user.id);
  return c.body(null, 204);
});

export function slots(value: unknown) {
  if (!value || typeof value !== "object") throw bad("Missing capacity.");
  const out: Slots = {};
  for (const service of services) {
    const n = (value as Slots)[service];
    if (n !== undefined) {
      if (!Number.isInteger(n) || n < 0 || n > 100) throw bad("Invalid capacity.");
      out[service] = n;
    }
  }
  return out;
}
export const runnerApi = new Hono<RunnerApp>();
runnerApi.use(async (c, next) => {
  const secret = c.req.header("authorization")?.match(/^Bearer (omr_[a-f0-9]{64})$/)?.[1];
  const key =
    secret &&
    (await repo
      .authenticate(c.env.DB)
      .bind(await hash(secret))
      .first<string>("id"));
  if (!key) throw bad("Invalid runner key.", 401);
  c.set("key", key);
  c.header("Cache-Control", "no-store");
  if (c.req.path.endsWith("/load")) return next();
  const instance = text(c.req.header("x-instance"), "Instance", 80),
    version = Number(c.req.header("x-protocol")) || 0;
  if (!/^[a-zA-Z0-9_-]+$/.test(instance) || !Number.isSafeInteger(version))
    throw bad("Invalid runner information.");
  c.set("instance", instance);
  await repo
    .seen(c.env.DB)
    .bind(Date.now(), version, key, Date.now() - 30000, version)
    .run();
  if (version !== PROTOCOL) throw bad("Update the runner.", 409);
  await next();
});
runnerApi.get("/connect", async (c) => {
  if (c.req.header("upgrade") !== "websocket") throw bad("Use WebSocket.");
  let capacity: Slots;
  try {
    capacity = slots(JSON.parse(c.req.header("x-capacity") ?? "null"));
  } catch {
    throw bad("Invalid capacity.");
  }
  const info = { instance: c.var.instance, key: c.var.key, capacity, free: { ...capacity } };
  return dispatch(c.env).fetch("https://dispatch/connect", {
    headers: { Upgrade: "websocket", runner: JSON.stringify(info) },
  });
});
runnerApi.get("/load", async (c) => {
  const online = await dispatch(c.env).online(),
    now = Date.now();
  const jobs = (await repo.load(c.env.DB).bind(now).all()).results;
  return c.json(
    services.map((service) => ({
      service,
      waiting: 0,
      running: 0,
      ...jobs.find((j) => j.service === service),
      free: online.reduce((sum, i) => sum + (i.free[service] ?? 0), 0),
    })),
  );
});
runnerApi.route("/", jobRoutes);
