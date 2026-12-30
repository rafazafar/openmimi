import { withBrowser } from "./helpers/browser.mjs";
// npm run build && node test/microphone.mjs
// Serve only local build files and fixtures. Chrome uses a virtual audio input.
import assert from "node:assert/strict";

const origin = "https://workspace.test";
await withBrowser(
  async (browser) => {
    const page = await browser.newPage({ viewport: { width: 1220, height: 780 }, locale: "en-US" });
    const failures = [];
    page.on("pageerror", (e) => failures.push(e.message));
    page.setDefaultTimeout(4000);
    let signedIn = true;
    await page.route("**/*", (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + pathname });
      if (pathname === "/p/sample/data") return route.fulfill({ json: { locked: true } });
      if (pathname === "/api/session")
        return route.fulfill({ json: { signedIn, missing: [], accounts: false, calendars: [] } });
      if (pathname === "/api/usage") return route.fulfill({ json: { seconds: 0, bytes: 0, meetings: 0 } });
      if (pathname.startsWith("/api/")) return route.fulfill({ json: [] });
      return route.fulfill({ path: "dist/index.html" });
    });
    await page.addInitScript(() => {
      const media = navigator.mediaDevices,
        get = media.getUserMedia.bind(media);
      window.calls = [];
      media.getUserMedia = async (options) => {
        window.calls.push(options);
        if (window.failure) throw new DOMException("", window.failure);
        const stream = await get(options);
        window.track = stream.getAudioTracks()[0];
        return stream;
      };
    });
    const popup = page.locator(".mic-setup[open]"),
      bar = page.locator(".mic-notice");
    const absent = async () => {
      assert.equal(await popup.count(), 0);
      assert.equal(await bar.count(), 0);
    };
    const snap = (name) =>
      process.env.SHOTS && page.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
    await page.clock.install();
    await page.goto(origin);
    await popup.waitFor();
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    await snap("setup");
    await popup.getByText("Remind me in 30 minutes").click();
    await bar.waitFor();
    await snap("notice");
    await page.goto(origin + "/settings");
    await bar.waitFor();
    await page.goto(origin);
    await page.reload();
    await bar.waitFor();
    await page.clock.fastForward(29 * 60_000);
    assert.equal(await popup.count(), 0);
    await page.getByRole("button", { name: "Record", exact: true }).click();
    await page.locator(".record-chooser").waitFor();
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    await page.getByRole("button", { name: "Record with microphone", exact: true }).click();
    await page.clock.fastForward(60_100);
    assert.equal(await popup.count(), 0);
    await page.getByText("Cancel", { exact: true }).click();
    await popup.waitFor();
    await page.keyboard.press("Escape");
    await bar.waitFor();
    await page.evaluate(() => {
      window.failure = "NotAllowedError";
    });
    await bar.getByText("Allow access").click();
    await popup.getByText("Microphone access is blocked").waitFor();
    await page.keyboard.press("Escape");
    await bar.getByText("How to allow access").click();
    await page.evaluate(() => {
      window.failure = "NotFoundError";
    });
    await popup.getByText("Check access again").click();
    await popup.getByText(/No microphone was found/).waitFor();
    await page.context().grantPermissions(["microphone"], { origin });
    await popup.waitFor({ state: "detached" });
    await page.reload();
    await page.locator(".home").waitFor();
    await absent();
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    await page.context().clearPermissions();
    await bar.waitFor();
    await page.context().grantPermissions(["microphone"], { origin });
    await bar.waitFor({ state: "detached" });

    // Hold the reported state at prompt so we can exercise the actual button and track cleanup.
    await page.addInitScript(() => {
      navigator.permissions.query = async () => {
        if (location.search === "?fallback") throw new TypeError();
        return Object.assign(new EventTarget(), { state: "prompt" });
      };
      localStorage.clear();
      if (location.search === "?ja")
        localStorage.setItem("openmimi-prefs", JSON.stringify({ lang: "ja", theme: "dark" }));
    });
    await page.reload();
    await popup.getByText("Allow microphone access").click();
    await page.waitForFunction(() => window.track?.readyState === "ended");
    assert.deepEqual(await page.evaluate(() => window.calls), [{ audio: true }]);
    await absent();
    await page.setViewportSize({ width: 390, height: 810 });
    await page.reload();
    await page.locator(".home").waitFor();
    await absent();
    await page.setViewportSize({ width: 1220, height: 780 });
    await popup.waitFor();
    await page.goto(origin + "/?ja");
    await popup.getByText("30分後に再通知").waitFor();
    await snap("setup-ja");
    await page.keyboard.press("Escape");
    await bar.waitFor();
    await snap("notice-ja");
    await page.context().clearPermissions();
    await page.goto(origin + "/?fallback");
    await popup.waitFor();
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    await page.goto(origin + "/p/sample");
    await page.locator("input[type=password]").waitFor();
    await absent();
    signedIn = false;
    await page.goto(origin);
    await page.locator(".gate").waitFor();
    await absent();
    assert.deepEqual(failures, []);
    console.log("Microphone setup checks passed.");
  },
  { args: ["--use-fake-device-for-media-stream"] },
);
