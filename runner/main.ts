import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import WebSocket from "ws";
import { PROTOCOL, services, type Job, type Phase, type Service, type Slots } from "../shared/runner.ts";
import { spool, wait, finish, type Requester } from "./audio.ts";
import { googleProfile } from "./google.ts";
import { discord } from "./discord.ts";

const env = process.env,
  origin = new URL(env.OPENMIMI_URL!),
  once = process.argv.includes("--once"),
  instance = crypto.randomUUID();
if (
  !env.RUNNER_KEY ||
  origin.username ||
  origin.password ||
  !(
    origin.protocol === "https:" ||
    (origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname))
  )
)
  throw Error("Set OPENMIMI_URL and RUNNER_KEY.");
const root = resolve(env.DATA_DIR ?? "/data", encodeURIComponent(origin.origin));
const slots: Slots = {
  discord: Number(env.DISCORD_SLOTS ?? 1),
  finish: Number(env.FINISH_SLOTS ?? 1),
  meet: Number(env.MEET_SLOTS ?? 0),
  test: Number(env.TEST_SLOTS ?? 0),
};
for (const n of Object.values(slots))
  if (!Number.isInteger(n) || n < 0 || n > 100) throw Error("Invalid slot count");
const headers = {
  authorization: "Bearer " + env.RUNNER_KEY,
  "x-instance": instance,
  "x-protocol": String(PROTOCOL),
  "x-capacity": JSON.stringify(slots),
};
const active = new Map<string, { service: Service; controller: AbortController }>();
let socket: WebSocket,
  stopping = false,
  claiming = false,
  another = false,
  worked = false;
const google = slots.meet
  ? googleProfile(
      resolve(root, "google-profile"),
      (message) => {
        if (
          socket?.readyState === WebSocket.OPEN &&
          (socket.bufferedAmount < 500000 || !message.includes(":frame:"))
        )
          socket.send(message);
      },
      () => claiming || [...active.values()].some((j) => j.service === "meet"),
    )
  : undefined;
function shutdown() {
  stopping = true;
  for (const job of active.values()) job.controller.abort("handoff");
  socket?.terminate();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
const request: Requester = async (path, method = "GET", body, extra) => {
  const res = await fetch(origin.origin + "/p/runner" + path, {
    method,
    headers: { ...headers, ...extra },
    redirect: "error",
    body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    signal: AbortSignal.timeout(path.includes("/output/") ? 300000 : 30000),
  });
  if (res.status === 401) shutdown();
  if (!res.ok) throw Error("HTTP " + res.status);
  return res;
};
const disk = spool(root, request, instance);
async function run(job: Job, controller: AbortController) {
  const { signal } = controller,
    { attempt, call } = job,
    path = "/jobs/" + job.id;
  let phase = job.phase;
  const renew = async () => {
    try {
      const reply = (await (await request(path + "/renew", "POST", { attempt, phase })).json()) as {
        stop: boolean;
        lost: boolean;
      };
      if (reply.stop) controller.abort(reply.lost ? "lost" : "stop");
    } catch {
      /* The local spool remains writable while the Worker is offline. */
    }
  };
  const update = (p: Phase) => {
    phase = p;
    void renew();
  };
  const timer = setInterval(renew, 20000);
  const capture = disk.capture(job);
  let result: object = {};
  try {
    if (job.stopping) controller.abort("stop");
    if (job.service === "finish") result = await finish(job, request, root, signal);
    else if (!signal.aborted && call) {
      if (call.service === "discord")
        result = {
          failure: job.token
            ? await discord(call, job.token, capture.push, signal, () => update("recording"))
            : "bad-credentials",
        };
      if (call.service === "meet")
        result = {
          failure: await (
            await import("./meet.ts")
          ).meet(
            call.url,
            call.locale === "ja",
            capture.push,
            signal,
            update,
            google?.status === "ready" ? await google.browser() : undefined,
          ),
        };
      if ("failure" in result && result.failure === "signin-required") google?.expired();
      if (call.service === "test") {
        update("recording");
        const sample = env.TEST_PCM ? readFileSync(env.TEST_PCM) : Buffer.alloc(32000);
        for (
          let i =
            job.attempt === 1 ? 0 : Math.min(call.seconds - 1, Math.floor((Date.now() - job.started) / 1000));
          i < call.seconds && !signal.aborted;
          i++
        ) {
          await wait(1000);
          const pos = (i * 32000) % sample.length;
          capture.push(sample.subarray(pos, pos + 32000));
        }
      }
    }
  } catch (e) {
    if (!signal.aborted) console.error("Recorder failed", job.service, e instanceof Error ? e.name : "error");
    result = job.attempt >= 3 ? { failure: "lost" } : { handoff: true };
  } finally {
    capture.close();
  }
  try {
    while (true) {
      try {
        await disk.drain();
        if (!disk.empty()) continue;
        if (signal.reason !== "lost")
          await request(path + "/end", "POST", {
            ...result,
            attempt,
            ...(signal.reason === "handoff" ? { handoff: true } : {}),
          });
        break;
      } catch (e) {
        if (stopping || /HTTP 4(?!29)/.test(String(e))) break;
        await wait(3000);
      }
    }
  } finally {
    clearInterval(timer);
  }
}
async function claim() {
  if (claiming) {
    another = true;
    return;
  }
  claiming = true;
  try {
    do {
      another = false;
      if (stopping || (once && worked)) return;
      const free = services.filter(
        (s) =>
          (s !== "meet" || google?.status === "guest" || google?.status === "ready") &&
          (slots[s] ?? 0) > [...active.values()].filter((j) => j.service === s).length,
      );
      if (!free.length) return;
      const job = (await (await request("/claim", "POST", { services: free })).json()) as Job | null;
      if (!job) continue;
      const controller = new AbortController();
      if (stopping) controller.abort("handoff");
      worked = true;
      active.get(job.id)?.controller.abort("lost");
      active.set(job.id, { controller, service: job.service });
      void run(job, controller).finally(() => {
        if (active.get(job.id)?.controller === controller) active.delete(job.id);
        if (once) shutdown();
        else void claim();
      });
      another = true;
    } while (another);
  } catch (e) {
    console.error("Claim failed", String(e));
  } finally {
    claiming = false;
  }
}
const health = setInterval(
  () => {
    if (google && google.status !== "checking") void google.check().then(claim);
  },
  15 * 60 * 1000,
);
if (google?.status === "checking") await google.check();
const poll = setInterval(() => void claim(), 60000);
const retry = setInterval(() => void disk.drain().catch(() => {}), 5000);
let delay = 1000;
while (!stopping) {
  await new Promise<void>((resolve) => {
    socket = new WebSocket(origin.origin.replace(/^http/, "ws") + "/p/runner/connect", {
      headers,
      handshakeTimeout: 15000,
    });
    socket.on("open", () => {
      delay = 1000;
      console.log("Connected", instance);
      if (google) socket.send("status:" + google.status);
      void disk
        .drain()
        .then(claim)
        .catch(() => {});
    });
    socket.on("message", (data) => {
      const message = data.toString();
      if (message.startsWith("google:")) {
        if (message.endsWith(":open")) return;
        void google
          ?.message(message)
          .then(() => {
            if (google.status === "ready" || google.status === "guest") void claim();
          })
          .catch(() => console.error("Google session interrupted"));
      } else if (message.startsWith("stop:")) active.get(message.slice(5))?.controller.abort("stop");
      else void claim();
    });
    socket.on("error", (e) => {
      console.error(e.message);
      if (/401|409/.test(e.message)) shutdown();
    });
    socket.on("close", (code) => {
      void google?.disconnect();
      if (code === 4001) shutdown();
      resolve();
    });
  });
  if (!stopping) {
    await wait(delay);
    delay = Math.min(30000, delay * 2);
  }
}
clearInterval(health);
await google?.close();
clearInterval(poll);
clearInterval(retry);
await disk.drain().catch(() => {});
