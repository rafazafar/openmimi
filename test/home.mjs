// npm run build && node test/home.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright-core";

const browser = await chromium.launch({ channel: "chromium", executablePath: process.env.CHROME });
const origin = "https://workspace.test";
const me = { id: "1", name: "Alex", settings: {}, picture: null };
const fixtures = {
  "/api/session": { signedIn: true, missing: [], accounts: true, calendars: ["google"], me, workspace: { name: "Studio", logo: null } },
  "/api/people": [me],
  "/api/calendar": { accounts: [{ provider: "google", state: "ok" }], events: [] },
  "/api/usage": { bytes: 24890000000, seconds: 105480, meetings: 47 },
  "/api/folders": [{ id: "project", name: "Design", root: true, starred: true, parentId: null, level: 2 }],
  "/api/meetings": ["Product review", "Weekly planning", "Team sync"].map((name, i) => ({
    id: String(i), name, folderId: "project", ownerId: me.id, status: "ready", contentType: "audio/webm",
    duration: 2350 - i * 534, createdAt: Date.now() - i * 86400000, level: 2,
  })),
  "/api/recorders": { sources: [], adapters: [] },
};
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      ...(mobile ? devices["iPhone 13"] : { viewport: { width: 1440, height: 800 } }),
      locale: "en-US", permissions: ["microphone"],
    });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e.stack); });
    let requests = 0;
    await page.route("**/*", route => {
      const { pathname, search } = new URL(route.request().url());
      if (pathname.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + pathname });
      if (pathname === "/api/recorders") requests++;
      if (pathname.startsWith("/api/")) return route.fulfill({ json: search === "?view=starred" ? [] : fixtures[pathname] ?? [] });
      return route.fulfill({ path: "dist/index.html" });
    });
    const snap = name => process.env.SHOTS && page.screenshot({ animations: "disabled", scale: "css", path: process.env.SHOTS + "/" + name + ".png" });
    const promo = page.locator(".home a[href='/recorders']:visible");
    await page.goto(origin);
    await promo.waitFor();
    assert.equal(requests, 1);
    const actions = await page.locator(".ways-grid button.way").allTextContents();
    assert.deepEqual(actions, mobile
      ? ["Instant record", "Upload file", "Transcribe URL"]
      : ["Instant record", "Upload & transcribe", "Record online meeting", "Transcribe from URL", "Record screen"]);
    assert.equal(await page.locator(".ways-grid .off").count(), 0);
    await snap(mobile ? "mobile" : "desktop");
    for (const width of mobile ? [320, 375, 493, 820] : [1101, 1100, 1024, 821, 390, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.locator(width <= 1100 ? ".ways-grid a" : ".home aside .recorder-card").waitFor();
      assert.equal(await promo.count(), 1);
      assert.ok(await page.locator(".ways-grid .way:visible").evaluateAll(ways =>
        ways.every(w => w.scrollWidth <= w.clientWidth && w.clientHeight >= 44)));
      if (mobile) assert.equal((await page.locator(".ways-grid").boundingBox()).height, 104);
      await snap((mobile ? "phone-" : "window-") + width);
    }
    await promo.focus();
    await page.keyboard.press("Enter");
    await page.locator(".recorders h1").waitFor();
    await page.goBack();
    await promo.waitFor();
    await page.goto(origin + "/records/recent");
    await page.getByRole("button", { name: "New Recording" }).click();
    assert.deepEqual(await page.getByRole("menuitem").allTextContents(), actions);
    await page.evaluate(() => localStorage.setItem("openmimi-prefs", JSON.stringify({ lang: "ja", theme: "dark" })));
    await page.setViewportSize({ width: mobile ? 320 : 1150, height: 800 });
    await page.getByRole("menu").waitFor({ state: "detached" });
    await page.goto(origin);
    await promo.waitFor();
    await snap(mobile ? "mobile-ja" : "desktop-ja");
    await page.locator(".home .icon-button[aria-label='レコーダーの案内を閉じる']:visible").click();
    assert.equal(await promo.count(), 0);
    const beforeReload = requests;
    await page.reload();
    await page.locator(".ways-grid").waitFor();
    assert.equal(requests, beforeReload);
    assert.equal(await promo.count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Home checks passed.");
} finally { await browser.close(); }
