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
    const errors = [],
      requests = [];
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
                  online: [
                    {
                      instance: "node1",
                      google: "guest",
                      key: "key",
                      capacity: { discord: 2 },
                      free: { discord: 1 },
                    },
                  ],
                },
        });
      if (pathname === "/api/discord") return route.fulfill({ json: { links: [], configured: true } });
      if (pathname === "/api/bots") {
        requests.push(req.postDataJSON());
        if (requests.length > 1) return route.fulfill({ json: { id: "next" } });
        return route.fulfill({ status: 503, json: { error: "Unavailable" } });
      }
      if (pathname.startsWith("/api/")) return route.fulfill({ json: fixtures[pathname] ?? [] });
      return route.fulfill({ path: "dist/index.html" });
    });
    const sent = [];
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { readText: async () => "paste-test+123@example.invalid\r\n" },
      });
    });
    await page.routeWebSocket("**/api/runners/key/node1/google", (ws) => {
      ws.onMessage((data) => {
        const input = JSON.parse(String(data));
        if (input.action === "login") ws.send("frame:fixture");
        else sent.push(input);
      });
    });
    await page.goto(origin + "/settings/runners");
    await page.getByText(/discord 1\/2/).waitFor();
    await page.getByRole("button", { name: ja ? "Google にログイン" : "Sign in to Google" }).click();
    await page.getByRole("button", { name: ja ? "ランナーのブラウザを開く" : "Open runner browser" }).click();
    await page.getByRole("button", { name: ja ? "貼り付け" : "Paste", exact: true }).click();
    await page.locator("dialog canvas:focus").waitFor();
    await page.locator("dialog canvas").evaluate((el) => {
      const data = new DataTransfer();
      data.setData("text/plain", "second-test");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    });
    await page.getByRole("button", { name: ja ? "ログインを確認" : "Verify sign-in" }).waitFor();
    await page
      .locator("dialog button")
      .filter({ hasText: ja ? "閉じる" : "Close" })
      .last()
      .click();
    await page.locator("dialog canvas").waitFor({ state: "detached" });
    assert.deepEqual(sent, [{ text: "paste-test+123@example.invalid" }, { text: "second-test" }]);
    await page.locator(".runner-form input").fill("home");
    assert.equal(await page.locator(".runner-form input[type=checkbox]").count(), 0);
    await page.locator(".runner-form button").click();
    const command = await page.locator(".runner-form textarea").inputValue();
    assert.ok(command.includes(secret) && command.includes("-v openmimi-key:/data"));
    const method = page.locator(".runner-form select");
    await method.selectOption("compose");
    const yaml = await page.locator(".runner-form textarea").inputValue();
    assert.ok(yaml.includes("image: " + command.split(" ").at(-1)));
    assert.ok(yaml.includes(`RUNNER_KEY: "${secret}"`) && yaml.includes(`OPENMIMI_URL: "${origin}"`));
    assert.ok(yaml.includes("name: openmimi-key"));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await method.selectOption("run");
    assert.equal(await page.locator(".runner-form textarea").inputValue(), command);
    await page.locator(".runner-form button").last().click();
    assert.equal(await page.locator(".runner-form textarea").count(), 0);
    await page.goto(origin + "/integrations");
    await page.locator("details summary").filter({ hasText: "Discord" }).click();
    await page.locator('input[name="channel"]').waitFor();
    for (const [status, label] of [
      ["busy", ja ? "ランナーは使用中です" : "Runner busy"],
      ["missing", ja ? "ランナーが未設定です" : "Runner not set up"],
    ]) {
      fixtures["/api/runners/meet"] = { status };
      await page.goto(origin);
      await page.locator(".start-record").click();
      await page.getByText(label).click();
      await page.locator(".runner-form").waitFor();
    }
    fixtures["/api/runners/meet"] = { status: "available" };
    await page.goto(origin);
    await page.locator(".start-record").click();
    const send = page
      .locator(".record-choice")
      .filter({ hasText: ja ? /^会議にボットを送る$/ : /^Send a meeting bot$/ });
    await send.waitFor();
    fixtures["/api/runners/meet"] = { status: "busy" };
    await send.click();
    await page.locator(".runner-form").waitFor();
    fixtures["/api/runners/meet"] = { status: "available" };
    await page.goto(origin);
    await page.locator(".start-record").click();
    await send.click();
    await page.locator(".url-box").fill("https://meet.google.com/abc-defg-hij");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: ja ? "会議にボットを送る" : "Send meeting bot" })
      .click();
    await page.getByText(ja ? "使用できるランナーがありません。" : "No runner is available.").waitFor();
    const url = "https://meet.google.com/abc-defg-hij";
    const failed = {
      ...fixtures["/api/meetings"][0],
      id: "old",
      status: "failed",
      duration: null,
      stored: false,
      language: "ja+en",
      error: "notice-failed",
      retryMeetUrl: url,
      segments: [],
      speakers: {},
      notes: { comments: [], attachments: [], bookmarks: [], highlights: [] },
      summary: null,
      translations: [],
    };
    fixtures["/api/meetings/old"] = failed;
    fixtures["/api/meetings/next"] = {
      ...failed,
      id: "next",
      status: "uploading",
      error: null,
      retryMeetUrl: null,
      bot: "joining",
    };
    await page.goto(origin + "/m/old");
    await page.getByRole("button", { name: ja ? "再参加" : "Rejoin", exact: true }).click();
    await page.waitForURL("**/m/next");
    assert.deepEqual(requests[1], { url, folder: "project", language: "ja+en", locale: ja ? "ja" : "en" });
    await page.goto(origin + "/m/old");
    await page.getByRole("button", { name: ja ? "会議のリンクを変更" : "Change meeting link" }).click();
    assert.equal(await page.locator(".url-box").inputValue(), url);
    const newUrl = "https://meet.google.com/xyz-abcd-xyz";
    await page.locator(".url-box").fill(newUrl);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: ja ? "会議にボットを送る" : "Send meeting bot" })
      .click();
    await page.waitForURL("**/m/next");
    assert.deepEqual(requests[2], { ...requests[1], url: newUrl });
    assert.deepEqual(errors, []);
    await page.close();
  }
});
