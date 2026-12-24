// Run against an isolated local Worker with no external AI credentials.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
const url = process.env.OPENMIMI_URL ?? "http://127.0.0.1:8897";
assert.match(url, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
let cookie = "";
async function api(path, data, method = data ? "POST" : "GET") {
  const res = await fetch(url + "/api" + path, {
    method,
    headers: { cookie, "x-requested-with": "smoke" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw Error(path + " " + res.status + " " + (await res.text()));
  if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
  return res;
}
async function until(check) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await sleep(300);
  }
  throw Error("Timed out: " + check);
}
await api("/login", { password: process.env.APP_PASSWORD });
const key = await (await api("/runners", { name: "local smoke" })).json();
const dir = mkdtempSync(join(tmpdir(), "runner-"));
const children = [];
function start() {
  const worker = spawn(process.execPath, ["main.ts"], {
    cwd: new URL(".", import.meta.url),
    stdio: "inherit",
    env: {
      ...process.env,
      OPENMIMI_URL: url,
      RUNNER_KEY: key.secret,
      TEST_SLOTS: "1",
      DATA_DIR: join(dir, String(children.length)),
    },
  });
  children.push(worker);
  return worker;
}
const machines = async () => (await (await api("/runners")).json()).online.filter((m) => m.key === key.id);
try {
  const first = start();
  await until(async () => (await machines()).length === 1);
  const add = async (seconds) => (await (await api("/bots", { seconds })).json()).id;
  const id = await add(13);
  await until(async () => (await machines()).some((m) => m.free.test === 0));
  start();
  start();
  await until(async () => (await machines()).length === 3);
  const ids = await Promise.all(Array.from({ length: 9 }, () => add(1)));
  await sleep(10500);
  first.kill(process.env.HARD_KILL ? "SIGKILL" : "SIGTERM");
  for (const meeting of [id, ...ids]) {
    await until(async () => (await (await api("/meetings/" + meeting)).json()).stored);
    const audio = await api("/meetings/" + meeting + "/audio");
    const size = (await audio.arrayBuffer()).byteLength;
    console.log(meeting, size);
    assert.ok(size > (meeting === id ? 54000 : 1000));
  }
} finally {
  await api("/runners/" + key.id, undefined, "DELETE");
  for (const worker of children) if (worker.exitCode === null && !worker.killed) worker.kill();
  rmSync(dir, { recursive: true, force: true });
}
