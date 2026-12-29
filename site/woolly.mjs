import assert from "node:assert/strict";
import { devices } from "playwright-core";
import { withBrowser } from "../test/helpers/browser.mjs";
import { inSeason } from "./src/season.mjs";

for (const [instant, active] of [
  ["2026-12-31T14:59:59.999Z", false],
  ["2026-12-31T15:00:00.000Z", true],
  ["2027-01-01T14:59:59.999Z", true],
  ["2027-01-07T15:00:00.000Z", true],
  ["2027-01-31T14:59:59.999Z", true],
  ["2027-01-31T15:00:00.000Z", false],
  ["2028-01-01T00:00:00.000Z", false],
])
  assert.equal(inSeason(Date.parse(instant)), active, instant);

const origin = "https://openmimi.zafar.dev";
await withBrowser(async (browser) => {
  await Promise.all(
    ["en", "ja", "zh"].map(async (lang) => {
      const phone = lang !== "en";
      const reduced = lang === "zh";
      const page = await browser.newPage({
        ...(phone ? devices["iPhone 13"] : { viewport: { width: 1440, height: 900 } }),
        reducedMotion: reduced ? "reduce" : "no-preference",
      });
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      if (!process.env.LIVE)
        await page.route(origin + "/**", async (route) => {
          const path = new URL(route.request().url()).pathname;
          const file = path === "/" ? "/index.html" : path.includes(".") ? path : path + ".html";
          await route.fulfill({ path: new URL("./public" + file, import.meta.url).pathname });
        });
      const toy = page.locator("#toy");
      const replay = page.locator("#woolly-replay");
      const start = new Date("2026-12-31T15:00:00Z");
      await page.clock.install({ time: new Date(+start - 60000) });
      await page.goto(origin + (lang === "en" ? "/" : "/" + lang));
      assert.equal(await replay.count(), 0);
      if (lang === "en") {
        await page.clock.fastForward(60000);
      } else {
        await page.clock.setSystemTime(start);
        await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
      }
      await page.waitForSelector("#toy.lure:not([data-dodging])");
      const press = () => (phone ? toy.tap() : toy.press("Enter"));
      await press();
      await page.waitForSelector("#toy.one:not([data-dodging])");
      await press();
      await page.waitForSelector("#toy.two");
      if (!reduced)
        assert.equal(await toy.evaluate((el) => el.getAnimations()[0].effect.getTiming().duration), 1900);
      await page.waitForSelector("#toy.two:not([data-dodging])");
      await press();
      await page.waitForSelector("#toy.caught:not([data-dodging])");
      assert.equal(
        await page.locator("#hint").textContent(),
        { en: "Tap or hold", ja: "タップか長押し", zh: "轻点或长按" }[lang],
      );
      if (phone) for (let i = 0; i < 8; i++) await press();
      else await page.keyboard.down("Space");
      await page.waitForSelector("#wash");
      if (!phone) await page.keyboard.up("Space");
      assert.equal(await page.locator("#year").textContent(), "2027");
      assert.equal(
        await page.locator("#greeting textPath").textContent(),
        { en: "Happy New Year!", ja: "あけましておめでとう！", zh: "新年快乐！" }[lang],
      );
      assert.equal(await page.locator("#skyline > svg").count(), reduced ? 0 : phone ? 4 : 8);
      if (process.env.SHOTS) {
        await page.waitForTimeout(2200);
        await page.screenshot({ path: "/tmp/om-" + lang + ".png" });
      }
      await replay.waitFor();
      await page.goto(origin + (lang === "en" ? "/ja" : "/"));
      await replay.waitFor();
      assert.equal(await toy.isVisible(), false);
      await replay.press("Enter");
      await page.waitForSelector("#toy.lure:not(.one):not(.two)");
      if (!phone) {
        await page.mouse.move(200, 500);
        await page.mouse.wheel(0, 600);
        await page.waitForFunction(() => scrollY > 100);
      }
      await page.clock.setSystemTime(new Date("2027-01-31T15:00:00Z"));
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      assert.equal(await replay.count(), 0);
      assert.equal(await toy.count(), 0);
      assert.deepEqual(errors, []);
      console.log(lang, "passed");
      await page.close();
    }),
  );
});
