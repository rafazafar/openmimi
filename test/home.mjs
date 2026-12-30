import { devices } from "playwright-core";
import { homeFixtures } from "./fixtures/home.mjs";
import { withBrowser } from "./helpers/browser.mjs";
// npm run build && node test/home.mjs
import assert from "node:assert/strict";

const origin = "https://workspace.test";
const fixtures = homeFixtures();
await withBrowser(async (browser) => {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      ...(mobile ? devices["iPhone 13"] : { viewport: { width: 1440, height: 800 } }),
      locale: "en-US",
      permissions: ["microphone"],
    });
    page.setDefaultTimeout(4000);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "bluetooth", { value: undefined });
      Object.defineProperty(navigator, "usb", { value: undefined });
    });
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.stack);
    });
    let requests = 0;
    await page.route("**/*", (route) => {
      const { pathname, search } = new URL(route.request().url());
      if (pathname.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + pathname });
      if (pathname === "/api/recorders") requests++;
      if (pathname === "/api/meetings" && search === "?view=recent&project=none")
        return route.fulfill({ json: [] });
      if (pathname === "/api/meetings" && search === "?view=shared&project=project")
        return route.fulfill({ json: [{ ...fixtures[pathname][0], level: 1 }] });
      if (pathname.startsWith("/api/"))
        return route.fulfill({ json: search === "?view=starred" ? [] : (fixtures[pathname] ?? []) });
      return route.fulfill({ path: "dist/index.html" });
    });
    const snap = (name) =>
      process.env.SHOTS &&
      page.screenshot({
        animations: "disabled",
        scale: "css",
        path: process.env.SHOTS + "/" + name + ".png",
      });
    const shortcut = page.locator('.record-controls a[href="/recorders"]'),
      promo = page.locator("#home-overview .recorder-card"),
      record = page.locator(".start-record"),
      choices = page.locator(".record-choice");
    await page.goto(origin);
    await shortcut.waitFor();
    await promo.waitFor({ state: "attached" });
    assert.equal(requests, 1);
    assert.equal(await choices.count(), 0);
    await snap(mobile ? "mobile" : "desktop");
    await record.click();
    const available = [
      "Send a meeting bot",
      ...(mobile ? [] : ["Record tab audio", "Record the screen"]),
      "Record with microphone",
      "Upload a file",
      "Transcribe from a URL",
      "Import from a recorder",
    ];
    await choices.filter({ hasText: /^Send a meeting bot$/ }).waitFor();
    assert.deepEqual(await choices.allTextContents(), available);
    assert.equal(await page.locator(".record-choice:disabled").count(), 0);
    await snap(mobile ? "sheet" : "chooser");
    await page.keyboard.press("End");
    assert(await choices.last().evaluate((el) => el === document.activeElement));
    await page.keyboard.press("ArrowDown");
    assert(await choices.first().evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Escape");
    assert(await record.evaluate((el) => el === document.activeElement));
    const project = page.locator(".home > .project-filter select"),
      rows = page.locator(".home .record-row"),
      tabs = page.locator(".home-tabs");
    await project.selectOption("none");
    await page.getByText("No matching recordings").waitFor();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await rows.last().waitFor();
    await page.locator(".record-sort").click();
    assert.equal(await rows.first().locator("b").first().innerText(), "Team sync");
    await page.locator(".record-sort").click();
    await project.selectOption("project");
    await page.locator("button.record-shortcut").click();
    assert.equal(await page.getByRole("combobox", { name: "Save to" }).inputValue(), "project");
    await page.keyboard.press("Escape");
    await tabs.getByText(mobile ? "Shared" : "Shared with me", { exact: true }).click();
    await rows.first().locator("input").check();
    const selection = page.getByRole("toolbar", { name: "Selected records" });
    await selection.getByText("View only").waitFor();
    assert(await selection.getByRole("button", { name: "Delete" }).isDisabled());
    assert(await selection.getByRole("button", { name: "Move" }).isDisabled());
    await tabs.getByText("Recent").click();
    await record.waitFor();
    await project.selectOption("");
    if (mobile) {
      await page.getByRole("button", { name: "Select", exact: true }).click();
      assert(await selection.getByRole("button", { name: "Export Markdown" }).isDisabled());
      await rows.first().locator(".record-link").tap();
      assert(await rows.first().locator("input").isChecked());
      await page.getByRole("button", { name: "Done", exact: true }).tap();
      await record.waitFor();
    } else {
      await page.locator(".home-columns select").selectOption("video");
      await page.getByText("No matching recordings").waitFor();
      await page.getByRole("button", { name: "Clear filters" }).click();
    }
    for (const width of mobile ? [320, 375, 493, 820] : [1101, 1100, 1024, 821, 390, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      const compact = width <= 820;
      await page.locator(".home-columns").waitFor({ state: compact ? "detached" : "visible" });
      const logo = page.locator(".topbar .brand img");
      await logo.evaluate((image) => image.decode());
      const mark = await logo.boundingBox();
      const find = await page.locator(".topbar .find").boundingBox();
      assert(mark.x >= 0 && mark.width > mark.height && mark.x + mark.width <= find.x);
      assert.equal(await shortcut.count(), 1);
      assert.ok(
        await page
          .locator(".record-controls > *")
          .evaluateAll(
            (ways) =>
              ways.length === 3 &&
              ways.every((w) => w.scrollWidth <= w.clientWidth && w.getBoundingClientRect().height >= 44),
          ),
      );
      assert.equal(
        (await page.locator(".record-row").first().boundingBox()).height,
        width <= 368 ? 56 : compact ? 58 : 52,
      );
      assert(await page.locator(".home").evaluate((el) => el.scrollWidth <= el.clientWidth));
      await snap((mobile ? "phone-" : "window-") + width);
    }
    await page.locator(".home-summary").click();
    await promo.waitFor();
    await page.locator("#home-overview .usage").getByText("47").waitFor();
    await page.keyboard.press("Escape");
    await promo.waitFor({ state: "hidden" });
    await shortcut.focus();
    await page.keyboard.press("Enter");
    await page.locator(".recorders h1").waitFor();
    const cards = page.locator(".recorder-art img");
    assert.equal(await cards.count(), 4);
    await page.locator(".more-recorders").click();
    assert.equal(await cards.count(), 10);
    await cards.evaluateAll((images) => Promise.all(images.map((image) => image.decode())));
    assert.equal(new Set(await cards.evaluateAll((images) => images.map((image) => image.src))).size, 10);
    if (process.env.SHOTS) {
      await page.setViewportSize({ width: mobile ? 390 : 1480, height: mobile ? 4200 : 1900 });
      const wrap = page.locator(".recorder-wrap");
      const path = process.env.SHOTS + (mobile ? "/products-mobile" : "/products");
      await wrap.screenshot({ path: path + ".png", scale: "css", animations: "disabled" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      await wrap.screenshot({ path: path + "-dark.png", scale: "css", animations: "disabled" });
    }
    // No hardware picker is available in this browser.
    await page.locator("#choice-omi").click();
    const pane = page.locator("#recorder-pane");
    assert.equal(await pane.locator('[data-method="omi-gatt"]').count(), 0);
    assert(await pane.locator('[data-method="omi-rest"]').isVisible());
    if (mobile) await page.keyboard.press("Escape");
    await page.locator("#choice-hidock").click();
    assert.equal(await pane.locator('[data-method="hidock-jensen"]').count(), 0);
    await pane.getByText(/Chrome or Edge/).waitFor();
    if (mobile) {
      await page.keyboard.press("Escape");
      await page.locator("#choice-hidock").waitFor();
    }
    await page.goBack();
    await shortcut.waitFor();
    await page.goto(origin + "/records/recent");
    await page.getByRole("button", { name: "New Recording" }).click();
    assert.deepEqual(
      await page.getByRole("menuitem").allTextContents(),
      mobile
        ? ["Instant record", "Upload file", "Send meeting bot", "Transcribe URL"]
        : [
            "Instant record",
            "Upload & transcribe",
            "Send meeting bot",
            "Record tab audio",
            "Transcribe from URL",
            "Record screen",
          ],
    );
    await page.evaluate(() =>
      localStorage.setItem("openmimi-prefs", JSON.stringify({ lang: "ja", theme: "dark" })),
    );
    await page.setViewportSize({ width: mobile ? 320 : 1150, height: 800 });
    await page.getByRole("menu").waitFor({ state: "detached" });
    await page.goto(origin);
    await shortcut.waitFor();
    await snap(mobile ? "mobile-ja" : "desktop-ja");
    await record.click();
    await choices.filter({ hasText: "マイクで録音" }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".home-summary").click();
    await promo.waitFor();
    await page.locator(".home .icon-button[aria-label='レコーダーの案内を閉じる']:visible").click();
    assert.equal(await promo.count(), 0);
    const beforeReload = requests;
    await page.reload();
    await shortcut.waitFor();
    assert.equal(requests, beforeReload);
    assert.equal(await promo.count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Home checks passed.");
});
