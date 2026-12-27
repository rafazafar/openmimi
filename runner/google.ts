import { desktop } from "./desktop.ts";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { existsSync, rmSync, mkdirSync } from "node:fs";
import type { GoogleState } from "../shared/runner.ts";

export const launchOptions = {
  executablePath: process.env.CHROMIUM,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: "en_US.UTF-8" },
  args: ["--autoplay-policy=no-user-gesture-required", "--disable-dev-shm-usage"],
  chromiumSandbox: process.env.CHROMIUM_SANDBOX === "1",
};
const home = "https://meet.google.com/";
export async function openProfile(dir: string) {
  mkdirSync(dir, { mode: 0o700, recursive: true });
  return chromium.launchPersistentContext(dir, {
    ...launchOptions,
    viewport: { width: 960, height: 720 },
    locale: "en-US",
    permissions: [],
    serviceWorkers: "block",
    acceptDownloads: false,
  });
}
async function signedIn(page: Page) {
  return (
    new URL(page.url()).origin === new URL(home).origin &&
    (await page
      .locator('[aria-label*="Google Account"], [aria-label*="Google アカウント"]')
      .first()
      .isVisible())
  );
}

// Keep the Google profile on this machine. Only send frames during an explicit admin session.
export function googleProfile(dir: string, send: (s: string) => void, busy: () => boolean) {
  let status: GoogleState = existsSync(dir) ? "checking" : "guest";
  let context: Promise<BrowserContext> | undefined;
  let session: string | undefined;
  let display: ReturnType<typeof desktop> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let previous: GoogleState = status;
  const browser = () =>
    (context ??= openProfile(dir)
      .then((ctx) => {
        ctx.on("close", () => {
          context = undefined;
        });
        return ctx;
      })
      .catch((e) => {
        context = undefined;
        throw e;
      }));
  function set(next: GoogleState) {
    status = next;
    send("status:" + status);
  }
  async function close() {
    const ctx = await context?.catch(() => undefined);
    await ctx?.close().catch(() => {});
    context = undefined;
  }
  function reply(id: string, data: string) {
    send("google:" + id + ":" + data);
  }
  async function finish(id: string, next: GoogleState) {
    if (session !== id) return;
    session = undefined;
    const current = display;
    display = undefined;
    clearTimeout(timer);
    set("checking");
    await current?.close();
    await close();
    if (next === "guest") {
      try {
        rmSync(dir, { force: true, recursive: true, maxRetries: 3 });
      } catch {
        next = "error";
      }
    }
    if (next === "checking") {
      reply(id, "verifying");
      await check(true);
    } else set(next);
    reply(id, status);
    reply(id, "close");
  }
  async function check(afterLogin = false) {
    if (session || (!afterLogin && busy()) || status === "guest") return;
    if (!existsSync(dir)) {
      set("expired");
      return;
    }
    set("checking");
    try {
      const ctx = await browser();
      const probe = await ctx.newPage();
      await probe.goto(home, { waitUntil: "domcontentloaded" });
      await probe
        .locator(
          '[aria-label*="Google Account"], [aria-label*="Google アカウント"], a[href*="accounts.google.com/ServiceLogin"]',
        )
        .first()
        .waitFor({ timeout: 12000 })
        .catch(() => {});
      const ok = await signedIn(probe);
      await probe.close();
      await close();
      set(ok ? "ready" : "expired");
    } catch {
      await close();
      set("error");
    }
  }
  async function start(id: string) {
    if (session || busy() || status === "checking" || status === "connecting" || status === "ready") {
      reply(id, "busy");
      reply(id, "close");
      return;
    }
    previous = status;
    session = id;
    set("connecting");
    timer = setTimeout(() => void finish(id, previous), 590000);
    try {
      await close();
      if (session !== id) return;
      display = desktop(
        dir,
        (jpeg) => {
          if (session === id) reply(id, "frame:" + jpeg);
        },
        () => void finish(id, "error"),
      );
      await display.start();
    } catch {
      await finish(id, "error");
    }
  }
  async function message(raw: string) {
    const id = raw.slice(7, 43),
      body = raw.slice(44);

    if (body === "close") return finish(id, previous);
    const cmd = JSON.parse(body);
    if (cmd.action === "login") return start(id);
    if (cmd.action === "logout") {
      if (session || busy() || status === "checking") {
        reply(id, "busy");
        reply(id, "close");
        return;
      }
      session = id;
      return finish(id, "guest");
    }
    if (session !== id || !display) return;
    if (cmd.action === "verify") return finish(id, "checking");
    await display.input(cmd);
  }
  return {
    get status() {
      return status;
    },
    browser,
    check,
    message,
    close: async () => {
      if (session) await finish(session, previous);
      await close();
    },
    expired: () => set("expired"),
    disconnect: () => (session ? finish(session, previous) : Promise.resolve()),
  };
}
