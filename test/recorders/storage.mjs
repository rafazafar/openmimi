import { wav } from "../factories/recording.mjs";
import { withBrowser, recorderPage, checkSelectionTarget } from "../helpers/browser.mjs";
import { session as makeSession } from "../factories/user.mjs";
// Run after npm run build. The real file worker runs against local test files.
import assert from "node:assert/strict";

await withBrowser(async (browser) => {
  const { page, errors } = await recorderPage(browser, 9000);
  const sources = [],
    writes = [];
  await page.route("**/*", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path === "/recorders") return route.fulfill({ path: "dist/index.html" });
    if (path.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + path });
    if (path === "/api/session") return route.fulfill({ json: makeSession() });
    if (path === "/api/recorders") return route.fulfill({ json: { sources, adapters: [] } });
    if (path === "/api/recorders/comu/list")
      return route.fulfill({
        json: {
          items: [
            { externalId: "n1", title: "Standup" },
            { externalId: "n2", title: "Planning" },
          ],
        },
      });
    if (path === "/api/recorders/comu/pull") {
      writes.push(req.postDataJSON());
      return route.fulfill({ json: { job: "notes" } });
    }
    if (path === "/api/recorders/jobs/notes")
      return route.fulfill({
        json: { state: "done", result: { items: [{ id: "standup", status: "created" }] } },
      });
    if (req.method() === "POST" && path.startsWith("/api/recorders/")) {
      const data = req.postDataJSON();
      writes.push(data);
      if (path.endsWith("/connections")) {
        const connection = {
          ...data,
          id: "drive",
          managedBy: "user",
          revision: 1,
          options: { ...data.options, audioHosts: [] },
        };
        sources.push(connection);
        return route.fulfill({ json: { connection } });
      }
      assert.equal(path, "/api/recorders/drive/import");
      if (writes.length === 3) return route.fulfill({ status: 409, json: { code: "unavailable" } });
      return route.fulfill({ json: { status: "created", id: "meeting" } });
    }
    return route.fulfill({ json: [] });
  });
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const snap = async (name) => {
    if (process.env.SHOTS)
      await page.screenshot({ path: process.env.SHOTS + "/" + name + ".png", animations: "disabled" });
  };
  await page.goto("https://mimi.test/recorders");
  await page.locator("#drive-files").waitFor({ state: "attached" });
  await snap("drive-home");
  const files = [
    wav("会議.wav", 1),
    wav("copy.wav", 1),
    wav("meeting.wav", 2),
    wav("ZOOM001_L.wav", 3),
    wav("ZOOM001_R.wav", 4),
  ];
  await page.locator("#drive-files").setInputFiles(files);
  await click("Select new");
  await snap("drive-scan");
  await checkSelectionTarget(page.locator(".storage-selected input").first());
  assert.equal(await page.locator(".storage-selected").count(), 2);
  await click("Review import");
  assert.equal(writes.length, 0);
  // Each step restores keyboard focus on the next animation frame.
  await page.locator("#storage-step:focus").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Review import", exact: true }).waitFor();
  await page.locator("#storage-step:focus").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(writes.length, 0);
  await page.locator("#drive-files").setInputFiles(files);
  await click("Select new");
  await click("Review import");
  await click("Import recordings");
  await page.locator(".recorder-picker input").setInputFiles(files);
  await click("Retry remaining files");
  await click("Done");
  assert.equal(writes.length, 4);
  assert.deepEqual(writes[2], writes[3]);
  assert.equal(writes[0].provider, "storage");
  assert.notEqual(writes[1].recording.externalId, writes[2].recording.externalId);
  await page.locator("#choice-storage em").waitFor();
  await page.setViewportSize({ width: 320, height: 740 });
  await page.locator("#drive-files").setInputFiles([wav("renamed.wav", 1), wav("meeting.wav", 7)]);
  await click("Select new");
  await snap("drive-repeat");
  await checkSelectionTarget(page.locator(".storage-selected input").first());
  assert.equal(await page.locator(".storage-selected").count(), 1);
  await page.locator(".storage-selected").getByText("meeting.wav").waitFor();
  assert(await page.locator(".storage-flow").evaluate((e) => e.scrollWidth <= e.clientWidth));
  await page.keyboard.press("Escape");
  // Use a real browser directory handle. Only the device picker is simulated.
  await page.evaluate(
    async (bytes) => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle("Recorder", { create: true });
      const nested = await dir.getDirectoryHandle("VOICE", { create: true });
      const file = await nested.getFileHandle("rec.wav", { create: true });
      const output = await file.createWritable();
      await output.write(new Uint8Array(bytes));
      await output.close();
      localStorage.setItem("openmimi-prefs", JSON.stringify({ lang: "ja", theme: "dark" }));
    },
    [...wav("rec.wav", 1).buffer],
  );
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle("Recorder");
  });
  await page.reload();
  await page.locator("#choice-storage").click();
  await click("録音フォルダーを選択");
  await page.getByText("rec.wav", { exact: true }).waitFor();
  assert.equal(await page.locator(".storage-rows input:disabled").count(), 1);
  await snap("drive-japanese");
  await page.evaluate(() => localStorage.removeItem("openmimi-prefs"));
  sources.push({
    id: "comu",
    label: "Comu notes",
    provider: "comu",
    paths: ["comu-rest"],
    cloud: true,
    managedBy: "user",
    revision: 1,
    options: { audioHosts: [] },
  });
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.reload();
  await page.locator("#choice-comu").click();
  await click("Choose notes");
  await checkSelectionTarget(page.getByLabel("Standup"));
  await page.getByLabel("Standup").check();
  await click("Review import (1)");
  assert.equal(writes.length, 4);
  await click("Import notes (1)");
  await page.getByRole("link", { name: "Open meeting" }).waitFor();
  assert.equal(writes.length, 5);
  assert.equal(writes.at(-1).externalId, "n1");
  assert.equal(writes.at(-1).selection.audio, false);
  assert.deepEqual(errors, []);
  console.log("Recorder file review, cancellation, grouping, batch import and repeat selection passed");
});
