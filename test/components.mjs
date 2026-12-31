import assert from "node:assert/strict";
import { build } from "vite";
import { withBrowser } from "./helpers/browser.mjs";

// Test the controls without the app, the extension or a server.
const [bundle] = await build({
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  logLevel: "error",
  build: {
    write: false,
    lib: { entry: "test/fixtures/components.tsx", formats: ["es"] },
  },
});
const script = bundle.output.find((file) => file.type === "chunk" && file.isEntry).code;

await withBrowser(async (browser) => {
  const page = await browser.newPage({ locale: "en-US" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => {
    console.error(error);
    errors.push(error.message);
  });
  await page.setContent("<style>.live-feed { height: 100px; overflow-y: auto }</style><body></body>");
  await page.addScriptTag({ type: "module", content: script });
  await page.waitForFunction(() => window.requests);

  const pending = (count) => page.waitForFunction((n) => window.requests.length === n, count);
  await page.evaluate(() => window.resource(0, false));
  await page.getByRole("button", { name: "Edit" }).waitFor();
  assert.equal(await page.evaluate(() => window.requests.length), 0);
  await page.evaluate(() => window.resource(0));
  await pending(1);
  await page.getByRole("status", { name: "Loading item" }).waitFor({ state: "attached" });
  await page.evaluate(() => window.resource(1));
  await pending(2);
  await page.evaluate(() => window.requests[1].reject(new Error("Request failed")));
  await page.getByRole("alert").getByText("Request failed").waitFor();
  await page.getByRole("button", { name: "Try again" }).click();
  await pending(3);
  await page.evaluate(() => window.requests[2].resolve("Current"));
  await page.getByText("Current", { exact: true }).waitFor();
  await page.evaluate(() => window.requests[0].resolve("Stale"));
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByText("Current!", { exact: true }).waitFor();

  // Do not show a result from another filter or put a stale response in the cache.
  await page.evaluate(() => window.cached("first"));
  await pending(4);
  await page.evaluate(() => window.requests[3].resolve("First list"));
  await page.getByText("First list").waitFor();
  await page.evaluate(() => window.cached("next"));
  await pending(5);
  await page.getByText("Empty").waitFor();
  await page.evaluate(() => window.cached("first"));
  await pending(6);
  await page.getByText("First list").waitFor();
  await page.evaluate(() => window.requests[4].resolve("Late list"));
  await page.evaluate(() => window.cached("next"));
  await pending(7);
  await page.getByText("Empty").waitFor();
  await page.evaluate(() => window.cached("first", false));
  await page.evaluate(() => window.requests[6].reject(new Error("Ignored")));
  await page.getByText("Empty").waitFor();
  assert.equal(await page.evaluate(() => window.requests.length), 7);

  // Do not reuse the first user's data when a second user opens the same filter.
  await page.evaluate(() => window.cached("first"));
  await pending(8);
  await page.getByText("First list").waitFor();
  await page.evaluate(() => window.requests[7].resolve("Updated list"));
  await page.getByText("Updated list").waitFor();
  await page.evaluate(() => window.cached("first", true, "B"));
  await pending(9);
  await page.getByText("Empty").waitFor();
  await page.evaluate(() => window.requests[8].resolve("Second user's list"));
  await page.getByText("Second user's list").waitFor();

  const select = (ids, keepHidden = false) =>
    page.evaluate(([ids, keep]) => window.selection(ids, keep), [ids, keepHidden]);
  const box = (name) => page.getByRole("checkbox", { name, exact: true });
  const all = box("Select all");
  await select(["Alpha", "Beta"]);
  await box("Alpha").check();
  assert(await all.evaluate((input) => input.indeterminate));
  await select(["Beta"], true);
  await page.getByText("0 selected").waitFor();
  await all.check();
  await select(["Alpha", "Beta"], true);
  await page.getByText("2 selected").waitFor();
  assert(await all.isChecked());
  await select(["Beta"]);
  await box("Alpha").waitFor({ state: "detached" });
  await all.uncheck();
  await select(["Alpha", "Beta"]);
  await box("Alpha").waitFor();
  assert(!(await box("Alpha").isChecked()));
  await all.check();
  await page.getByRole("button", { name: "Clear" }).click();
  await page.getByText("0 selected").waitFor();
  await select([]);
  await box("Beta").waitFor({ state: "detached" });
  assert(await all.isDisabled());

  await page.evaluate(() => window.search());
  const search = page.getByRole("searchbox", { name: "Find members" });
  await search.fill("Sam");
  assert.equal(await search.getAttribute("placeholder"), "Name");
  assert.equal(await page.getByPlaceholder("Filter").inputValue(), "Sam");
  assert.equal(await page.locator("label.search").count(), 1);

  await page.evaluate(() => window.dialog(true));
  const dialog = page.getByRole("dialog", { name: "Confirm change" });
  const submit = dialog.getByRole("button", { name: "Delete" });
  await dialog.waitFor();
  assert(await submit.isDisabled());
  await dialog.getByRole("textbox").press("Enter");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByText("Closed").waitFor();
  await page.evaluate(() => window.dialog(false));
  await submit.click();
  await page.getByText("Submitted").waitFor();

  const render = (changes, spinner = false) =>
    page.evaluate(
      ([live, spin]) => window.transcript(live, spin),
      [{ state: "on", lines: [], partial: "", problem: "", ...changes }, spinner],
    );
  const log = page.getByRole("log", { name: "Live transcript" });
  await render({ state: "connecting" }, true);
  await log.locator(".spin").waitFor({ state: "attached" });
  await render({ state: "connecting" });
  await log.locator(".spin").waitFor({ state: "detached" });
  await render({});
  await log.getByText("Listening.", { exact: false }).waitFor();
  const lines = Array.from({ length: 16 }, (_, at) => ({ at, text: "Line " + at }));
  await render({ lines, partial: "Typing" });
  await log.getByText("Typing").waitFor();
  assert.equal(await log.locator(".partial time").innerText(), "1:04");
  await page.waitForFunction(() => document.querySelector(".live-feed").scrollTop > 0);
  await log.evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  await render({ lines, partial: "Changed" });
  await log.getByText("Changed").waitFor();
  assert.equal(await log.evaluate((el) => el.scrollTop), 0);
  await render({ state: "failed", problem: "Offline" });
  await log
    .getByRole("alert")
    .getByText(/Offline/)
    .waitFor();
  assert.deepEqual(errors, []);
});
console.log("Resource, cache, selection, search, dialog, loading, retry and live transcript checks passed.");
