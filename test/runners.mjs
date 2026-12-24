import assert from "node:assert/strict";
import { homeFixtures } from "./fixtures/home.mjs";
import { withBrowser } from "./helpers/browser.mjs";
const origin = "https://workspace.test";
await withBrowser(async (browser) => {
  for (const ja of [false, true]) {
    const page = await browser.newPage({
      permissions: ["microphone"],
      locale: ja ? "ja-JP" : "en-US",
      viewport: { width: ja ? 390 : 1280, height: 850 },
    });
    page.setDefaultTimeout(3500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const fixtures = homeFixtures();
    fixtures["/api/session"].admin = true;
    fixtures["/api/session"].speech = "cloudflare";
    const secret = "omr_" + "a".repeat(64);
    await page.route("**/*", (route) => {
      const req = route.request(),
        { pathname } = new URL(req.url());
      if (pathname.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + pathname });
      if (pathname === "/api/runners")
        return route.fulfill({
          json:
            req.method() === "POST"
              ? { id: "key", secret }
              : {
                  keys: [{ name: "Runner", id: "key", version: 1 }],
                  online: [{ instance: "node1", key: "key", capacity: { discord: 2 }, free: { discord: 1 } }],
                },
        });
      if (pathname === "/api/discord") return route.fulfill({ json: { links: [], configured: true } });
      if (pathname === "/api/bots") return route.fulfill({ status: 503, json: { error: "Unavailable" } });
      if (pathname.startsWith("/api/")) return route.fulfill({ json: fixtures[pathname] ?? [] });
      return route.fulfill({ path: "dist/index.html" });
    });
    await page.goto(origin + "/settings/runners");
    await page.getByText(/discord 1\/2/).waitFor();
    await page.locator(".runner-form input:not([type=checkbox])").fill("home");
    await page.locator(".runner-form input[type=checkbox]").check();
    await page.locator(".runner-form button").click();
    const command = await page.locator(".runner-form textarea").inputValue();
    assert.ok(command.includes(secret) && command.endsWith(":browser"));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator(".runner-form button").last().click();
    assert.equal(await page.locator(".runner-form textarea").count(), 0);
    await page.goto(origin + "/integrations");
    await page.locator("details summary").filter({ hasText: "Discord" }).click();
    await page.locator('input[name="channel"]').waitFor();
    await page.goto(origin);
    await page
      .locator(".ways-grid button")
      .filter({ hasText: ja ? "URL" : "Transcribe from URL" })
      .click();
    await page.locator(".url-box").fill("https://meet.google.com/abc-defg-hij");
    await page.getByRole("button", { name: ja ? "レコーダーを送信" : "Send recorder" }).click();
    await page.getByText(ja ? "使用できるランナーがありません。" : "No runner is available.").waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
});
