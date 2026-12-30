import assert from "node:assert/strict";
import { withBrowser, checkSelectionTarget } from "./helpers/browser.mjs";
import { homeFixtures } from "./fixtures/home.mjs";
import { wav } from "./factories/recording.mjs";

const origin = "https://workspace.test";
const audio = wav("meeting.wav", 0).buffer;

async function workspace(browser, mobile) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    locale: "en-US",
    permissions: ["microphone"],
    isMobile: mobile,
    hasTouch: mobile,
  });
  page.setDefaultTimeout(5000);
  const errors = [],
    jobs = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } });
  });
  const f = homeFixtures();
  f["/api/events"] = { events: [], more: false };
  Object.assign(f["/api/session"], { speech: "elevenlabs", speechModel: "scribe_v3", summaries: true });
  const meeting = (f["/api/meetings/0"] = {
    ...f["/api/meetings"][0],
    stored: true,
    link: null,
    language: "auto",
    contentType: "audio/wav",
    segments: Array.from({ length: 30 }, (_, idx) => ({
      idx,
      start: idx,
      end: idx + 1,
      speaker: "a",
      text: "Meeting notes",
    })),
    speakers: {},
    notes: { comments: [], attachments: [], bookmarks: [], highlights: [] },
    translations: [],
    rev: 1,
    minutesLanguage: null,
    versions: {},
    summary: null,
  });
  await page.route("**/*", (route) => {
    const req = route.request(),
      { pathname, search } = new URL(req.url());
    if (pathname.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + pathname });
    if (pathname.endsWith("/audio")) return route.fulfill({ body: audio, contentType: "audio/wav" });
    if (pathname === "/api/meetings/0/transcribe") {
      jobs.push(req.postDataJSON());
      if (jobs.length === 1)
        return route.fulfill({ status: 400, json: { error: "Please try again. ".repeat(32) } });
      meeting.language = jobs.at(-1).language;
      return route.fulfill({ status: 202, json: {} });
    }
    if (pathname.startsWith("/api/"))
      return route.fulfill({ json: search === "?view=starred" ? [] : (f[pathname] ?? []) });
    return route.fulfill({ path: "dist/index.html" });
  });
  return { page, errors, meeting, jobs };
}

async function quickFind(page, mobile) {
  const finder = page.locator(".finder"),
    query = finder.getByRole("combobox", { name: /Search titles/ }),
    hits = finder.locator("#find-results [role=option]"),
    scopes = finder.getByRole("group", { name: "Search categories" }),
    filters = finder.getByRole("button", { name: "Filters", exact: true });
  const clickScope = (name) => scopes.getByRole("button", { name, exact: true }).click();
  const results = async (n) => {
    await finder.locator('[aria-busy="false"]').waitFor({ state: "attached" });
    assert.equal(await hits.count(), n);
  };
  const record = homeFixtures()["/api/meetings"][0];
  let release,
    failures = 0;
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  const requests = [];
  await page.route("**/api/meetings?*q=*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(Object.fromEntries(params));
    const text = params.get("q");
    if (text === "old") await slow;
    if (text === "offline" && !failures++)
      return route.fulfill({ status: 503, json: { error: "Try again" } });
    return route.fulfill({
      json:
        text === "missing"
          ? []
          : [
              {
                ...record,
                name: "Meeting " + text,
                match: "The meeting notes are ready",
                matchAt: 14.8,
                matchSpeaker: "Aya",
              },
            ],
    });
  });
  await page.route("**/api/knowledge?*", (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill({
      json:
        q === "notes"
          ? ["action", "decision"].map((kind) => ({
              id: kind,
              projectId: "project",
              projectName: "Design",
              kind,
              title: kind + " notes",
              at: Date.now(),
            }))
          : [],
    });
  });
  await page.goto(origin);
  const trigger = page.locator(".topbar .find");
  await trigger.waitFor();
  if (mobile) await trigger.tap();
  else await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  await query.waitFor();
  assert(await query.evaluate((el) => el === document.activeElement));
  await results(3);
  assert.equal(await finder.locator("#find-fields").isVisible(), false);
  const old = page.waitForRequest("**/api/meetings?q=old");
  await query.fill("old");
  await old;
  await query.fill("notes");
  await results(3);
  release();
  await hits.first().locator(".hit-time").getByText("00:14").waitFor();
  assert.match(await hits.first().innerText(), /Aya/);
  assert.equal(await hits.first().locator("mark").count(), 2);
  assert.equal(await hits.first().getAttribute("href"), "/m/0?q=notes#t=14");
  await query.press("ArrowUp");
  assert.equal(await query.getAttribute("aria-activedescendant"), "find-result-2");
  await query.press("ArrowDown");
  assert.equal(await query.getAttribute("aria-activedescendant"), "find-result-0");
  await clickScope("Decisions");
  await results(1);
  assert.equal(await hits.first().getAttribute("href"), "/folders/project/knowledge#entry=decision");
  await clickScope("Actions");
  await results(1);
  assert.match(await hits.first().innerText(), /action notes/);
  await clickScope("All");
  await filters.click();
  await finder.getByRole("combobox", { name: "Filter by project" }).selectOption("project");
  await finder.getByRole("textbox", { name: "Filter by speaker" }).fill("Aya");
  await results(1);
  assert.deepEqual(requests.at(-1), { q: "notes", folder: "project", speaker: "Aya" });
  await filters.click();
  await query.press("Enter");
  await page.waitForURL(origin + "/m/0?q=notes#t=14");
  await page.locator(".transcript li").first().waitFor();
  await page.goBack();
  await query.waitFor();
  assert.equal(await query.inputValue(), "notes");
  await results(1);
  await finder.getByRole("button", { name: "Clear speaker filter" }).click();
  await results(3);
  await finder.getByRole("button", { name: "Clear project filter" }).click();
  await query.fill("missing");
  await finder.getByText("No results found").waitFor();
  await query.fill("offline");
  await finder.getByRole("button", { name: "Try again" }).click();
  await results(1);
  await finder.getByRole("button", { name: "Clear search" }).click();
  await results(3);
  await page.keyboard.press("Escape");
  await finder.waitFor({ state: "detached" });
  await trigger.click();
  assert.equal(await query.inputValue(), "");
  await page.keyboard.press("Escape");
  assert(await trigger.evaluate((el) => el === document.activeElement));
}

async function selectMeetings(page, mobile) {
  await page.goto(origin + "/");
  const checkbox = (name) => page.getByRole("checkbox", { name, exact: true });
  const first = checkbox("Select Product review"),
    second = checkbox("Select Weekly planning"),
    all = checkbox("Select all");
  async function toggle(input, x, y) {
    await checkSelectionTarget(input, mobile ? 48 : 44);
    const position = { x, y };
    if (mobile) await input.tap({ position });
    else await input.click({ position });
    assert.equal(page.url(), origin + "/");
  }
  await first.waitFor();
  await first.scrollIntoViewIfNeeded();
  const initialY = (await first.boundingBox()).y;
  await toggle(first, 3, 3);
  assert.equal((await first.boundingBox()).y, initialY);
  assert(await first.isChecked());
  assert(await all.evaluate((el) => el.indeterminate));
  const actions = page.getByRole("toolbar", { name: "Selected records" });
  const toolbar = await actions.boundingBox();
  const scroller = await page.locator(".home-main").boundingBox();
  assert(
    mobile ? toolbar.y >= scroller.y + scroller.height : toolbar.y + toolbar.height <= scroller.y,
    "The selection bar must stay outside the scrollable list.",
  );
  for (const name of ["Export Markdown", "Move", "Delete", "Clear selection"]) {
    const button = actions.getByRole("button", { name, exact: true });
    assert(await button.isVisible());
    if (mobile) {
      const box = await button.boundingBox();
      assert(box.width >= 44 && box.height >= 44 && box.x + box.width <= page.viewportSize().width);
    }
  }
  await toggle(second, 41, 41);
  assert(await second.isChecked());
  await toggle(all, 41, 3);
  assert.equal(await page.locator(".record-row .tick input:checked").count(), 3);
  await toggle(all, 3, 41);
  assert.equal(await page.locator(".record-row .tick input:checked").count(), 0);
  if (mobile) {
    // All data requests in this test are local fixtures, including Trash and Undo.
    await toggle(first, 41, 3);
    await page.locator(".picked").getByRole("button", { name: "Delete", exact: true }).click();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await undo.waitFor();
    const shell = await page.locator(".shell").boundingBox();
    assert(shell.y + shell.height <= (await undo.boundingBox()).y);
    await undo.tap();
    await page.locator(".toast").filter({ hasText: "Restored." }).waitFor();
    await page.getByRole("button", { name: "Dismiss", exact: true }).tap();
    await page.locator(".toast").waitFor({ state: "hidden" });
  }
  await page.locator('a.record-link[href="/m/0"]').click();
  await page.locator(".transcript li").first().waitFor();
}

async function chooseLanguage(page, name) {
  await page.getByRole("button", { name: /^Transcription language/ }).click();
  await page.getByRole("menuitemradio").first().waitFor();
  assert.equal(await page.getByRole("menuitemradio").count(), 4);
  assert.equal(await page.getByRole("menuitemradio", { checked: true }).innerText(), "Detect automatically");
  await page.getByRole("menuitemradio", { name, exact: true }).click();
  const confirm = page.getByRole("dialog");
  await confirm.waitFor();
  return confirm;
}

async function checkMobileTranscript({ page, meeting, jobs }) {
  const picker = page.locator(".spoken-picker"),
    player = page.locator(".player");
  assert.equal(await page.locator(".by").count(), 0);
  await player.waitFor();
  const start = await player.boundingBox();
  const dialog = await chooseLanguage(page, "Japanese + English");
  assert.equal(await dialog.getByRole("combobox").inputValue(), "ja+en");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  assert.equal(jobs.length, 0);
  const more = page.locator(".meeting > header").getByRole("button", { name: "More", exact: true });
  await more.click();
  await page.getByRole("menuitem", { name: "Copy all" }).click();
  const dismiss = page.locator(".toast").getByRole("button", { name: "Dismiss" });
  async function checkToast() {
    await dismiss.waitFor();
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".toast")).opacity === "1");
    const toast = await page.locator(".toast").boundingBox(),
      script = await page.locator(".script").boundingBox();
    assert(script.y + script.height <= toast.y && toast.y + toast.height <= start.y);
    assert.deepEqual(await player.boundingBox(), start);
    await player.locator(".speed").click();
    await page.getByRole("menu").waitFor();
    await page.keyboard.press("Escape");
    await dismiss.click();
    await dismiss.waitFor({ state: "hidden" });
  }
  await checkToast();
  for (const attempt of [1, 2]) {
    const modal = await chooseLanguage(page, "English");
    assert.equal(await modal.getByRole("combobox").inputValue(), "en");
    assert.equal(jobs.length, attempt - 1);
    await modal.getByRole("button", { name: "Transcribe", exact: true }).click();
    if (attempt === 1) {
      await page.locator(".toast.bad").waitFor();
      await checkToast();
    } else await picker.filter({ hasText: "English" }).waitFor();
    assert.deepEqual(jobs.at(-1), { language: "en" });
  }
  await page.getByRole("tab", { name: "Minutes" }).click();
  assert.equal(await picker.count(), 0);
  await page.getByRole("tab", { name: "Transcript" }).click();
  meeting.translations = [{ language: "ja", at: Date.now(), missing: 0, status: "ready" }];
  meeting.language = "auto";
  await page.reload();
  await page.locator(".script-actions .display-mode").waitFor();
  for (const width of [320, 365, 375, 380, 390, 460, 461, 493, 820]) {
    await page.setViewportSize({ width, height: 700 });
    await page.waitForFunction((w) => innerWidth === w && matchMedia("(width: " + w + "px)").matches, width);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    for (const selector of [".script-tabs", ".player .keys"]) {
      assert(
        await page.locator(selector).evaluate((el) => {
          const items = Array.from(el.children, (item) => item.getBoundingClientRect());
          return (
            el.scrollWidth <= el.clientWidth &&
            items.every(
              (box, i) => box.x >= 0 && box.right <= innerWidth && (!i || box.x >= items[i - 1].right - 0.5),
            )
          );
        }),
        selector + " overflows at " + width,
      );
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const restrictions of [
    { level: 1 },
    { level: 2, stored: false },
    { stored: true, status: "transcribing" },
  ]) {
    Object.assign(meeting, restrictions);
    await page.reload();
    await page.locator(".script-actions small").waitFor();
    assert.equal(await picker.count(), 0);
  }
  meeting.status = "ready";
}

async function drawer(page, mobile) {
  const nav = page.locator("dialog.nav-drawer");
  const hamburger = page.getByRole("button", { name: "Menu", exact: true });
  const active = () =>
    page.waitForFunction(() => {
      const sheet = document.querySelector(".drawer-sheet");
      return (
        sheet &&
        sheet.getBoundingClientRect().left === 0 &&
        getComputedStyle(document.querySelector(".drawer-shade")).opacity === "1"
      );
    });
  const closed = () => nav.waitFor({ state: "detached" });
  await hamburger.click();
  await active();
  assert(await nav.evaluate((node) => node.contains(document.activeElement)));
  await nav.locator(".recent-record[aria-current=page]").waitFor();
  await page.keyboard.press("Escape");
  await closed();
  assert(await hamburger.evaluate((el) => el === document.activeElement));
  await hamburger.click();
  await active();
  await nav.locator(".drawer-search").click();
  await page.locator(".finder input").first().waitFor();
  await closed();
  await page.keyboard.press("Escape");
  await hamburger.click();
  await active();
  await nav.getByRole("button", { name: "Hide Projects" }).click();
  assert.equal(await nav.getByRole("link", { name: "Design" }).count(), 0);
  await nav.getByRole("link", { name: "Home", exact: true }).click();
  await closed();
  await page.locator(".record-controls").waitFor();
  if (mobile) {
    await hamburger.tap();
    await active();
    await nav.getByRole("button", { name: "Show Projects" }).click();
    await nav.getByRole("link", { name: "Design" }).waitFor();
    const touch = await page.context().newCDPSession(page);
    for (const x of [245, 217, 132, 50, 0]) {
      await touch.send("Input.dispatchTouchEvent", {
        type: x === 245 ? "touchStart" : x ? "touchMove" : "touchEnd",
        touchPoints: x ? [{ x, y: 180 }] : [],
      });
    }
    await touch.detach();
    await closed();
    assert.equal(page.url(), origin + "/");
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
    await hamburger.tap();
    await active();
    await page.touchscreen.tap(380, 400);
    await closed();
    await hamburger.tap();
    await nav.getByRole("link", { name: "Settings", exact: true }).click();
    await closed();
    await page.locator(".settings .hamburger").click();
    await nav.locator(".settings-links").waitFor();
    await nav.getByRole("button", { name: "Close menu" }).click();
    await closed();
  } else {
    const expand = page.getByRole("button", { name: "Expand", exact: true });
    await page.getByRole("button", { name: "Collapse", exact: true }).click();
    await page.reload();
    await expand.click();
    await page.locator(".shell > .sidebar .nav-item span").first().waitFor();
    await page.setViewportSize({ width: 821, height: 700 });
    await expand.click();
    await active();
    await nav.locator(".nav-scroll").hover();
    await page.mouse.wheel(0, 240);
    await page.waitForFunction(() => document.querySelector(".drawer-sheet .nav-scroll").scrollTop > 0);
    await page.mouse.click(780, 400);
    await closed();
  }
}

await withBrowser(async (browser) => {
  const noScript = await browser.newPage({ javaScriptEnabled: false });
  await noScript.route("**/*", (route) => route.fulfill({ path: "dist/index.html" }));
  await noScript.goto(origin);
  assert.match(await noScript.locator("body").innerText(), /Enable JavaScript to open OpenMimi/);
  await noScript.close();
  for (const mobile of [true, false]) {
    const ctx = await workspace(browser, mobile);
    const { page, errors } = ctx;
    await quickFind(page, mobile);
    await selectMeetings(page, mobile);
    await drawer(page, mobile);
    if (mobile) {
      await page.goto(origin + "/m/0");
      await page.locator(".transcript li").first().waitFor();
      await checkMobileTranscript(ctx);
    } else {
      await page.goto(origin + "/m/0");
      await page.locator(".by").waitFor();
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});
console.log(
  "Quick Find, meeting selection, navigation, language controls and playback with messages passed.",
);
