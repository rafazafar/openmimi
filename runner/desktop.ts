import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const keys = new Map(
  Object.entries({
    Enter: "Return",
    Tab: "Tab",
    Backspace: "BackSpace",
    Delete: "Delete",
    ArrowDown: "Down",
    ArrowUp: "Up",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Escape: "Escape",
  }),
);

// A private X display inside the container. Only a human controls the login browser.
// No VNC server, browser debugging port or shell. Never put typed text in argv.
export function desktop(dir: string, frame: (jpeg: string) => void, failed: () => void) {
  const temp = mkdtempSync(join(tmpdir(), "mimi-display-"));
  const env = {
    PATH: process.env.PATH,
    HOME: temp,
    LANG: "C.UTF-8",
    DISPLAY: ":97",
    XAUTHORITY: join(temp, "auth"),
  };
  const children: ChildProcess[] = [];
  let stopped = false;
  let inputs = Promise.resolve();
  function run(file: string, args: string[], long = false, input?: string) {
    const child = spawn(file, args, { env, stdio: ["pipe", "pipe", "ignore"] });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    if (long) {
      children.push(child);
      child.once("error", () => {
        if (!stopped) failed();
      });
      child.once("exit", () => {
        if (!stopped) failed();
      });
    }
    return child;
  }
  function command(file: string, args: string[], input?: string) {
    return new Promise<void>((resolve, reject) => {
      const child = run(file, args, false, input);
      child.once("error", () => reject(Error("Display tool unavailable")));
      child.once("close", (code) => (code === 0 ? resolve() : reject(Error("Display command failed"))));
    });
  }
  const x = (args: string[], input?: string) => command("xdotool", args, input);
  async function start() {
    mkdirSync(dir, { mode: 0o700, recursive: true });
    writeFileSync(env.XAUTHORITY, "", { mode: 0o600 });
    await command("xauth", ["-q"], "add :97 . " + randomBytes(16).toString("hex") + "\n");
    if (stopped) return;
    run(
      "Xvfb",
      [env.DISPLAY, "-screen", "0", "960x720x24", "-nolisten", "tcp", "-auth", env.XAUTHORITY, "-noreset"],
      true,
    );
    for (let i = 0; !stopped; i++) {
      try {
        await x(["getdisplaygeometry"]);
        break;
      } catch {
        if (i >= 50) throw Error("Display unavailable");
        await wait(100);
      }
    }
    if (stopped) return;
    const url = "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmeet.google.com%2F";
    run(
      process.env.CHROMIUM ?? "/usr/bin/chromium",
      [
        "--user-data-dir=" + dir,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-dev-shm-usage",
        "--window-position=0,0",
        "--window-size=960,720",
        "--kiosk",
        ...(process.env.CHROMIUM_SANDBOX === "1" ? [] : ["--no-sandbox"]),
        url,
      ],
      true,
    );
    const capture = run(
      "ffmpeg",
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "x11grab",
        "-framerate",
        "3",
        "-video_size",
        "960x720",
        "-i",
        env.DISPLAY,
        "-threads",
        "1",
        "-q:v",
        "4",
        "-f",
        "mjpeg",
        "pipe:1",
      ],
      true,
    );
    let buffer: Buffer = Buffer.alloc(0);
    capture.stdout.on("data", (chunk: Buffer) => {
      if (stopped) return;
      buffer = Buffer.concat([buffer, chunk]);
      let end;
      while ((end = buffer.indexOf(Buffer.from([255, 217]))) >= 0) {
        if (end < 440000) frame(buffer.subarray(0, end + 2).toString("base64"));
        buffer = buffer.subarray(end + 2);
      }
      if (buffer.length > 2000000) failed();
    });
  }
  function input(cmd: { x?: number; y?: number; text?: string; key?: string; scroll?: number }) {
    inputs = inputs
      .then(async () => {
        if (stopped) return;
        if (
          typeof cmd.x === "number" &&
          typeof cmd.y === "number" &&
          cmd.x >= 0 &&
          cmd.x < 960 &&
          cmd.y >= 0 &&
          cmd.y < 720
        )
          await x(["mousemove", String(Math.floor(cmd.x)), String(Math.floor(cmd.y)), "click", "1"]);
        else if (typeof cmd.text === "string" && cmd.text.length <= 512 && !/[\x00-\x1f\x7f]/.test(cmd.text))
          await x(["type", "--delay", "1", "--file", "-"], cmd.text);
        else if (cmd.key && keys.has(cmd.key)) await x(["key", keys.get(cmd.key)!]);
        else if (typeof cmd.scroll === "number") await x(["click", cmd.scroll > 0 ? "5" : "4"]);
      })
      .catch(() => {
        if (!stopped) failed();
      });
    return inputs;
  }
  async function close() {
    stopped = true;
    for (const child of children.reverse()) {
      if (child.exitCode !== null || child.signalCode || !child.pid) continue;
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill("SIGTERM");
      const timeout = setTimeout(() => child.kill("SIGKILL"), 4000);
      await exited;
      clearTimeout(timeout);
    }
    rmSync(temp, { force: true, recursive: true });
  }
  return { start, input, close };
}
