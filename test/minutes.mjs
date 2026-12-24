import assert from "node:assert/strict";
import { withBrowser } from "./helpers/browser.mjs";
import { homeFixtures } from "./fixtures/home.mjs";

await withBrowser(async (browser) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    permissions: ["microphone"],
    locale: "en-US",
  });
  page.setDefaultTimeout(6000);
  const fixtures = homeFixtures();
  const errors = [],
    writes = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const meeting = {
    ...fixtures["/api/meetings"][0],
    stored: false,
    language: "en",
    segments: [{ idx: 0, start: 0, end: 1, speaker: "a", text: "Hello" }],
    speakers: {},
    notes: { comments: [], attachments: [], bookmarks: [], highlights: [] },
    translations: [],
    rev: 1,
    minutesLanguage: null,
    versions: {},
    summary: {
      title: "Release",
      sections: [{ heading: "Plan", blocks: [{ kind: "text", text: "Ship", segment: 0 }] }],
    },
  };
  fixtures["/api/meetings/0"] = meeting;
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + path });
    if (path === "/api/meetings/0/summary") {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { rev: 1 + writes.length } });
    }
    if (path.startsWith("/api/")) return route.fulfill({ json: fixtures[path] ?? [] });
    return route.fulfill({ path: "dist/index.html" });
  });
  await page.goto("https://workspace.test/m/0");
  await page.getByRole("button", { name: "Edit minutes", exact: true }).click();
  const lines = page.locator(".doc.editing textarea");
  await lines.nth(1).fill("Ship today");
  await lines.nth(1).press("End");
  await lines.nth(1).press("Enter");
  await lines.nth(2).waitFor();
  assert(await lines.nth(2).evaluate((el) => el === document.activeElement));
  const saved = page.waitForResponse((res) => res.url().endsWith("/summary"));
  await lines.nth(2).fill("Publish notes");
  await saved;
  await page.locator(".edit-tools [role=status]").filter({ hasText: "Saved" }).waitFor();
  assert.equal(writes[0].rev, 1);
  assert.deepEqual(
    writes[0].summary.sections[0].blocks.map((b) => b.text),
    ["Ship today", "Publish notes"],
  );
  const flushed = page.waitForResponse((res) => res.url().endsWith("/summary"));
  await lines.nth(2).fill("Final");
  await lines.nth(2).press("Escape");
  await flushed;
  assert.equal(writes[1].rev, 2);
  assert.equal(writes[1].summary.sections[0].blocks[1].text, "Final");
  assert.deepEqual(errors, []);
  console.log("Minutes editing, keyboard focus, autosave and flush passed.");
});
