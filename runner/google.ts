import { chromium, type BrowserContext, type Page } from "playwright-core";
import { existsSync, rmSync, mkdirSync } from "node:fs";
import type { GoogleState } from "../shared/runner.ts";

export const launchOptions = {
  executablePath: process.env.CHROMIUM,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: "en_US.UTF-8" },
  args: ["--autoplay-policy=no-user-gesture-required", "--disable-dev-shm-usage"],
  chromiumSandbox: process.env.CHROMIUM_SANDBOX === "1",
};
const accounts = "https://accounts.google.com";
const home = "https://meet.google.com/";
const login = accounts + "/ServiceLogin?continue=" + encodeURIComponent(home);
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
  let page: Page | undefined;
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
    page = undefined;
    clearTimeout(timer);
    set("checking");
    await close();
    if (next === "guest") {
      try {
        rmSync(dir, { force: true, recursive: true, maxRetries: 3 });
      } catch {
        next = "error";
      }
    }
    set(next);
    reply(id, next);
    reply(id, "close");
  }
  async function check() {
    if (session || busy() || status === "guest") return;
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
      const ctx = await browser();
      if (session !== id) return;
      const p = await ctx.newPage();
      await ctx.route("**/*", (r) => {
        const u = new URL(r.request().url());
        if (
          u.protocol !== "https:" ||
          u.port ||
          !/(^|\.)(google\.com|googleapis\.com|gstatic\.com|googleusercontent\.com)$/.test(u.hostname)
        )
          return r.abort();
        if (r.request().isNavigationRequest() && ![accounts, new URL(home).origin].includes(u.origin))
          return r.abort();
        return r.continue();
      });
      ctx.on("page", (popup) => void popup.close().catch(() => {}));
      await p.goto(login, { waitUntil: "domcontentloaded" });
      page = p;
      let away = 0;
      while (session === id) {
        if (await signedIn(p)) return await finish(id, "ready");
        if (new URL(p.url()).origin === accounts) {
          away = 0;
          const frame = await p.screenshot({ type: "jpeg", quality: 75, timeout: 5000 }).catch(() => null);
          if (frame && session === id && new URL(p.url()).origin === accounts)
            reply(id, "frame:" + frame.toString("base64"));
        } else if (++away > 30) return await finish(id, "error");
        await new Promise((r) => setTimeout(r, 450));
      }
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
    const p = page;
    if (!p || session !== id || new URL(p.url()).origin !== accounts) return;
    if (Number.isFinite(cmd.x) && Number.isFinite(cmd.y)) await p.mouse.click(cmd.x, cmd.y);
    else if (typeof cmd.text === "string" && cmd.text.length <= 512) await p.keyboard.insertText(cmd.text);
    else if (
      [
        "Tab",
        "Enter",
        "ArrowDown",
        "ArrowUp",
        "ArrowLeft",
        "ArrowRight",
        "Backspace",
        "Delete",
        "Escape",
      ].includes(cmd.key)
    )
      await p.keyboard.press(cmd.key);
    else if (Number.isFinite(cmd.scroll)) await p.mouse.wheel(0, cmd.scroll);
  }
  return {
    get status() {
      return status;
    },
    browser,
    check,
    message,
    close,
    expired: () => set("expired"),
    disconnect: () => (session ? finish(session, previous) : Promise.resolve()),
  };
}
