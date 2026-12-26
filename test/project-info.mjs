import assert from "node:assert/strict";
import { withBrowser } from "./helpers/browser.mjs";
import { homeFixtures } from "./fixtures/home.mjs";

await withBrowser(async (browser) => {
  const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 800 } });
  const fixtures = homeFixtures();
  fixtures["/api/session"].speech = "elevenlabs";
  const project = { brief: "Our spring release", words: ["Legacy"], rev: 0 };
  const data = {
    entries: [],
    rev: 0,
    total: 0,
    processed: 0,
    runs: [],
    running: false,
    auto: false,
    error: null,
  };
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.setDefaultTimeout(4500);
  await page.route("**/*", (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + path });
    if (path === "/api/projects/project/knowledge") {
      if (request.method() === "POST") {
        const { id, op, rev, fact } = request.postDataJSON();
        assert.equal(rev, data.rev++);
        const row = data.entries.find((e) => e.id === id);
        if (op === "save") {
          if (row) Object.assign(row, fact);
          else
            data.entries.push({
              ...fact,
              id: String(data.rev),
              at: Date.now(),
              history: [],
              source: null,
              locked: true,
              confirmed: true,
              dismissed: false,
            });
        } else if (op === "dismiss") row.dismissed = true;
      }
      return route.fulfill({ json: data });
    }
    if (path === "/api/projects/project") {
      if (request.method() === "PUT") {
        Object.assign(project, request.postDataJSON());
        project.rev++;
      }
      return route.fulfill({ json: project });
    }
    if (path.startsWith("/api/")) return route.fulfill({ json: fixtures[path] ?? [] });
    return route.fulfill({ path: "dist/index.html" });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByRole("textbox", { name, exact: true });
  const save = async () => {
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
  };
  const fits = async () =>
    assert.equal(
      await page.locator(".project-info").evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      true,
    );
  await page.goto("https://workspace.test/folders/project/about");
  await field("Project brief").fill("Revised brief");
  await button("Add person").click();
  await field("Name").fill("Ada Chen");
  await field("Role and affiliation").fill("Release manager");
  await field("Aliases and other spellings").fill("AC, 陳");
  await field("Pronunciation").fill("Aida");
  await save();
  assert.deepEqual(data.entries[0].aliases, ["AC", "陳"]);
  await button("Add term").click();
  await field("Term").fill("PRA");
  await field("Meaning").fill("Pre-release audit");
  await save();
  await page.getByText("Additional spellings", { exact: false }).first().click();
  assert.equal(await page.getByLabel("Additional spellings, one per line").inputValue(), "Legacy");
  await button("Save").click();
  await button("Discard changes").waitFor({ state: "hidden" });
  assert.deepEqual(project, { words: ["Legacy"], brief: "Revised brief", rev: 1 });
  await fits();
  await page.setViewportSize({ width: 320, height: 740 });
  await fits();
  await button("Edit Ada Chen").click();
  assert.equal(await field("Pronunciation").inputValue(), "Aida");
  await field("Role and affiliation").fill("Operations lead");
  await save();
  await page.getByRole("link", { name: "Knowledge", exact: true }).click();
  await page.getByText("Operations lead", { exact: true }).first().waitFor();
  await page.getByText("Pre-release audit", { exact: true }).first().waitFor();
  await page.getByRole("link", { name: "Project info", exact: true }).click();
  await button("Edit PRA").click();
  await button("Hide entry").click();
  await button("Edit PRA").waitFor({ state: "hidden" });
  assert.equal(data.entries[1].dismissed, true);
  fixtures["/api/folders"][0].level = 1;
  await page.reload();
  await page.getByText("Operations lead", { exact: true }).waitFor();
  assert.equal(await button("Edit Ada Chen").count(), 0);
  assert.equal(await button("Add person").count(), 0);
  assert.deepEqual(problems, []);
});
console.log("Project information, shared references, mobile and viewer checks passed.");
