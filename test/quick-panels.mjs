import assert from "node:assert/strict";
import { devices } from "playwright-core";
import { homeFixtures } from "./fixtures/home.mjs";
import { withBrowser } from "./helpers/browser.mjs";

const origin = "https://workspace.test";
const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
const folder = (id, name, parentId = null, level = 2) => ({ id, name, root: !parentId, parentId, level });

await withBrowser(async (browser) => {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      ...(mobile ? devices["iPhone 13"] : { viewport: { width: 1200, height: 740 } }),
      locale: "en-US",
      reducedMotion: "reduce",
      permissions: ["microphone"],
    });
    page.setDefaultTimeout(4500);
    const errors = [],
      writes = [],
      links = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const data = homeFixtures();
    const session = data["/api/session"];
    session.speech = "elevenlabs";
    session.accounts = !mobile;
    const folders = data["/api/folders"];
    if (mobile) folders.length = 0;
    else
      folders.unshift(
        folder("jp", "ココログモニタ"),
        folder("mtg", "内部 MTG", "jp"),
        folder("view", "View only", null, 1),
        folder("nested", "Editable", "view"),
      );
    let refresh = "";
    await page.route("**/*", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + path });
      if (path === "/api/folders") {
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON();
          writes.push(body);
          const id = "new-" + writes.length;
          folders.unshift(folder(id, body.name));
          return route.fulfill({ status: 201, json: { id } });
        }
        if (refresh === "offline") return route.fulfill({ status: 503, json: { error: "Offline" } });
        if (refresh === "stale") return route.fulfill({ json: folders.slice(1) });
      }
      if (path === "/api/links") {
        links.push(route.request().postDataJSON());
        return route.fulfill({ status: 400, json: { error: "Test complete" } });
      }
      if (path.startsWith("/api/")) return route.fulfill({ json: data[path] ?? [] });
      return route.fulfill({ path: "dist/index.html" });
    });
    await page.goto(origin);
    const press = (el) => (mobile ? el.tap() : el.click());
    const button = (name) => page.getByRole("button", { name, exact: true });
    const account = page.getByRole("button", { name: /Workspace and account/ });
    await press(account);
    const panel = page.locator("dialog.quick-panel");
    await panel.getByText(mobile ? "Shared workspace" : "Alex", { exact: true }).waitFor();
    assert.equal(await button("Install as an app").count(), 0);
    await press(panel.getByRole("radio", { name: "日本語" }));
    await panel.getByText("文字起こし言語").waitFor();
    assert.equal(await panel.getByRole("radio", { name: "日本語" }).isChecked(), true);
    await press(panel.getByRole("radio", { name: "English" }));
    await panel.getByText("Japanese + English").waitFor();
    if (!mobile) {
      await page.keyboard.press("End");
      assert(await focused(button("Sign out")));
    }
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    assert(await focused(account));

    const save = page.getByRole("button", { name: /^Save to/ });
    const search = panel.getByRole("combobox");
    if (!mobile) {
      await press(button("Record tab audio"));
      const tab = page.getByRole("radio", { name: /Browser tab only/ });
      await tab.check();
      await page.getByLabel("Spoken language").selectOption("ja");
      await save.press("ArrowDown");
      await search.waitFor();
      assert(await focused(search));
      await page.setViewportSize({ width: 390, height: 298 });
      await panel.locator(".sheet-close").waitFor();
      const bounds = await panel.boundingBox();
      assert(bounds.y >= 0 && bounds.y + bounds.height <= 298);
      await page.setViewportSize({ width: 1200, height: 740 });
      await panel.locator(".sheet-close").waitFor({ state: "hidden" });
      const options = panel.getByRole("option");
      assert.equal(await options.count(), 5);
      assert.equal(await options.nth(1).innerText(), "Design");
      assert.equal(await panel.getByRole("option", { name: "View only", exact: true }).count(), 0);
      assert(await options.last().getByText("View only").isVisible());
      await search.fill("ｺｺﾛｸﾞ mtg");
      assert.equal(await options.count(), 1);
      await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
      assert(await panel.isVisible());
      await search.press("Enter");
      assert.equal(await save.getAttribute("title"), "ココログモニタ / 内部 MTG");
      assert(await focused(save));
      assert(await tab.isChecked());
      assert.equal(await page.getByLabel("Spoken language").inputValue(), "ja");
      await save.click();
      await search.press("ArrowUp");
      await search.press("Enter");
      assert.equal(await save.getAttribute("title"), "ココログモニタ");
      await save.click();
      await panel.getByText("New project").click();
      await page.getByLabel("Project name").fill("  ＤＥＳＩＧＮ ");
      await button("Select existing project").click();
      assert.equal(await save.getAttribute("title"), "Design");
      assert.deepEqual(writes, []);
      await page.keyboard.press("Escape");
    }
    await press(page.locator(".start-record"));
    await press(button("Transcribe from a URL"));
    const url = "https://example.test/meeting.mp3";
    await page.locator("textarea.url-box").fill(url);
    await page.getByLabel("Spoken language").selectOption("en");
    await press(save);
    await search.waitFor();
    if (mobile) {
      assert(!(await focused(search)));
      assert.equal(await panel.getByRole("option").count(), 1);
      assert((await panel.getByRole("option").boundingBox()).height >= 44);
    }
    await search.fill("Planning");
    await search.press("Enter");
    await page.getByLabel("Project name").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await search.inputValue(), "Planning");
    assert(await focused(search));
    await press(button("Create “Planning”"));
    assert.equal(await page.getByLabel("Project name").inputValue(), "Planning");
    if (mobile) assert.equal(await panel.getByRole("radio").count(), 0);
    else assert(await panel.getByRole("radio", { name: "Only me" }).isChecked());
    refresh = "offline";
    await press(button("Create and select"));
    const retry = button("Refresh list");
    await retry.waitFor();
    refresh = "stale";
    await press(retry);
    await panel.getByRole("alert").waitFor();
    refresh = "";
    await press(retry);
    await panel.waitFor({ state: "detached" });
    assert.deepEqual(writes, [{ name: "Planning", parentId: null, private: !mobile }]);
    assert.equal(await save.getAttribute("title"), "Planning");
    assert.deepEqual(links, []);
    await press(button("Start transcription"));
    await page.getByText("Test complete").waitFor();
    assert.deepEqual(links, [{ url, language: "en", folderId: "new-1" }]);
    await page.keyboard.press("Escape");
    // Keep sign-out unavailable during an upload, even if the panel is already open when it ends.
    const release = Promise.withResolvers();
    await page.route("**/api/meetings", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await release.promise;
      return route.fulfill({ status: 400, json: { error: "Test complete" } });
    });
    await press(button("Upload a file"));
    await page.locator('.dropzone input[type="file"]').setInputFiles({
      name: "sample.wav",
      mimeType: "audio/wav",
      buffer: Buffer.from("test"),
    });
    await press(save);
    await press(panel.getByRole("option", { name: "Planning" }));
    const pending = page.waitForRequest((r) => r.url() === origin + "/api/meetings" && r.method() === "POST");
    await press(button("Transcribe"));
    assert.equal((await pending).postDataJSON().folderId, "new-1");
    await press(account);
    assert(await panel.getByRole("button", { name: /^Sign out/ }).isDisabled());
    release.resolve();
    await button("Sign out").waitFor();
    assert(await button("Sign out").isEnabled());
    await page.keyboard.press("Escape");
    await press(account);
    await press(panel.getByRole("button", { name: /Transcription language/ }));
    await page.waitForURL(origin + "/settings/preferences");
    assert.equal(await panel.count(), 0);
    if (!mobile) {
      await page.goto(origin + "/events");
      await button("Routing rules").click();
      const pattern = page.getByLabel("Event title contains");
      await pattern.fill("Weekly sync");
      const destination = page.getByRole("button", { name: /^Project or folder/ });
      await destination.click();
      await search.fill("a");
      assert.equal(await panel.getByRole("option").first().innerText(), "Planning");
      await search.fill("Partners");
      await button("Create “Partners”").click();
      await panel.getByRole("radio", { name: "Workspace" }).check();
      await button("Create and select").click();
      await panel.waitFor({ state: "detached" });
      assert.deepEqual(writes[1], { name: "Partners", parentId: null, private: false });
      assert.equal(await destination.getAttribute("title"), "Partners");
      assert.equal(await pattern.inputValue(), "Weekly sync");
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Account and project picker checks passed.");
});
