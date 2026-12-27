import assert from "node:assert/strict";
import { withBrowser } from "./helpers/browser.mjs";
import { homeFixtures } from "./fixtures/home.mjs";

const now = Date.now();
const offsetDate = (days) => new Date(now + days * 86_400_000).toISOString().slice(0, 10);
const knowledgePath = "/api/projects/project/knowledge";
const source = {
  meeting: "0",
  name: "Product review",
  start: 41.2,
  quote: "We agreed on January 17 after moving the security review.",
  recordedAt: now - 2 * 86_400_000,
};
const entries = [
  {
    id: "launch",
    kind: "deadline",
    title: "Launch the new workspace",
    due: "2027-01-10",
    owner: "Alex",
    status: "open",
    detail: "Deploy after the security review.",
    at: now - 4000,
    confirmed: true,
    locked: false,
    dismissed: false,
    source: {
      meeting: "1",
      name: "Launch planning",
      start: 10,
      quote: "We agreed on January 10 for launch.",
    },
    history: [],
    pending: {
      kind: "deadline",
      title: "Launch the new workspace",
      due: "2027-01-17",
      owner: "Alex",
      status: "open",
      detail: "The revised plan sets January 17.",
      at: now,
      source,
    },
  },
  {
    id: "estimate",
    kind: "action",
    title: "Send the implementation estimate",
    due: "2027-01-13",
    owner: "Mika",
    status: "open",
    detail: "Include the new security review scope.",
    at: now,
    confirmed: false,
    locked: false,
    dismissed: false,
    source,
    history: [
      {
        kind: "action",
        title: "Send the implementation estimate",
        due: "2027-01-11",
        owner: "Mika",
        status: "open",
        detail: "Include the new security review scope.",
        source,
        at: now - 10_000,
      },
    ],
    proposal: {
      kind: "action",
      title: "Send the implementation estimate",
      owner: "Mika",
      due: "2027-01-15",
      status: "proposed",
      detail: "Mika asked whether Friday is possible.",
      at: now,
      source: { ...source, quote: "Would Friday be possible for the estimate?" },
    },
  },
  ...[
    [
      "overview",
      "Rollout awaiting security review",
      "The revised launch plan is ready. Alex will send it once security review is complete.",
    ],
    ["decision", "Mobile support moves to Phase 2", "Client approval is recorded in the product review."],
    ["action", "Send the revised rollout plan", "Share the updated dates before the next meeting."],
    ["risk", "The staging review could slip", "The security team has one reviewer available this week."],
    ["question", "Who owns support after launch?", "The client will confirm at the next meeting."],
    ["person", "田中 真理", "セキュリティ責任者"],
    ["term", "SLO", "Service-level objective"],
  ].map(([kind, title, detail]) => ({
    id: kind,
    kind,
    title,
    detail,
    due: kind === "action" ? offsetDate(17) : "",
    ...(kind === "term" ? { aliases: ["Service Level Objective"], pronunciation: "ess el oh" } : {}),
    owner: "",
    status: "open",
    at: now - 4000,
    confirmed: false,
    locked: false,
    dismissed: false,
    source,
    history: [],
  })),
  ...[
    ["overdue", "Verify the acceptance script", offsetDate(-2), "Céline Moreau", "open", undefined],
    ["soon", "Book the client walkthrough", offsetDate(1), "Ken", "open", undefined],
    ["blocked", "Export the staging report", "", "Mika", "open", "blocked"],
    ["waiting", "Confirm support availability", "", "Avery Smith", "open", "waiting"],
    ["done", "Share the review recording", "", "Alex Parker", "resolved", undefined],
  ].map(([id, title, due, owner, status, progress]) => ({
    id,
    kind: "action",
    title,
    due,
    owner,
    detail: id === "overdue" ? "Check each login flow. ".repeat(8).trim() : "",
    status,
    progress,
    at: now - 4000,
    source,
    history: [],
    locked: false,
    confirmed: false,
    dismissed: false,
  })),
  ...[
    ["alex", "Alex Parker", [], "Project lead"],
    ["kenji", "Kenji Tanaka", ["Ken"], "Facilitates the walkthrough"],
    ["avery", "Avery Smith", [], "Supports the roll-out"],
    ["mika-chen", "Mika Chen", [], "Implementation lead"],
    ["mika-abe", "Mika Abe", [], "Security reviewer"],
  ].map(([id, title, aliases, detail]) => ({
    id,
    kind: "person",
    title,
    aliases,
    detail,
    due: "",
    owner: "",
    status: "open",
    at: now - 4000,
    source,
    history: [],
    locked: false,
    confirmed: false,
    dismissed: false,
  })),
];

async function fixture(page, editable = true, extra = []) {
  const data = {
    rev: 0,
    auto: false,
    running: false,
    error: null,
    total: 5,
    processed: 4,
    entries: structuredClone([...entries, ...extra]),
    runs: [
      {
        at: now,
        model: "fixture-model",
        prompt: "1",
        ms: 1234,
        input: 321,
        output: 123,
        changes: 3,
        failed: false,
      },
    ],
  };
  const fixtures = homeFixtures(),
    writes = [],
    saves = [];
  fixtures["/api/folders"][0].level = editable ? 2 : 1;
  fixtures["/api/meetings/0"] = {
    ...fixtures["/api/meetings"][0],
    stored: false,
    language: "ja+en",
    timed: true,
    segments: [{ idx: 0, start: 41.2, end: 45, speaker: "a", text: source.quote }],
    speakers: {},
    notes: { comments: [], attachments: [], bookmarks: [], highlights: [] },
    translations: [],
    rev: 1,
    minutesLanguage: null,
    versions: {},
  };
  await page.addInitScript((lastVisit) => {
    localStorage.setItem("openmimi-microphone-reminder", String(Date.now() + 30 * 60 * 1000));
    if (!localStorage.getItem("openmimi.knowledge.visit.1.project"))
      localStorage.setItem("openmimi.knowledge.visit.1.project", String(lastVisit));
    if (navigator.permissions) {
      const previous = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (descriptor) =>
        descriptor.name === "microphone"
          ? Promise.resolve(Object.assign(new EventTarget(), { state: "granted" }))
          : previous(descriptor);
    }
  }, now - 2000);
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + path });
    if (path === knowledgePath) {
      if (route.request().method() === "POST") {
        const command = route.request().postDataJSON();
        assert.equal(command.rev, data.rev);
        writes.push(command.op);
        data.rev++;
        if (["pause", "defer", "resume"].includes(command.op)) {
          const entry = data.entries.find((e) => e.id === command.id);
          entry.pausedAt = command.op === "pause" ? now : undefined;
          entry.deferredUntil = command.until;
        }
        if (command.op === "accept") {
          const entry = data.entries.find((e) => e.id === command.id);
          const { pending, ...past } = entry;
          Object.assign(entry, pending, { confirmed: true, history: [past] });
          delete entry.pending;
        }
        if (command.op === "save") {
          const original = data.entries.find((entry) => entry.id === command.id);
          const next = {
            id: command.id ?? "manual",
            ...command.fact,
            at: Date.now(),
            confirmed: true,
            locked: true,
            dismissed: false,
            source: null,
            history: original ? [structuredClone(original), ...original.history] : [],
          };
          saves.push(command.fact);
          if (original) Object.assign(original, next);
          else data.entries.push(next);
        }
        if (command.op === "update") data.running = true;
        if (command.op === "stop") Object.assign(data, { running: false, auto: false });
      }
      return route.fulfill({ json: data });
    }
    if (path === "/api/meetings/0/public") return route.fulfill({ json: null });
    if (path.startsWith("/api/")) return route.fulfill({ json: fixtures[path] ?? [] });
    return route.fulfill({ path: "dist/index.html" });
  });
  return { writes, saves };
}

await withBrowser(async (browser) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
    timezoneId: "UTC",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { writes, saves } = await fixture(page);
  page.setDefaultTimeout(4000);
  await page.goto("https://workspace.test/folders/project");
  const knowledge = page.getByRole("link", { name: "Knowledge", exact: true });
  await knowledge.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Where things stand", exact: true }).waitFor();
  assert.equal(await knowledge.getAttribute("aria-current"), "page");
  const panel = page.locator(".knowledge-panel"),
    launch = page.locator("#knowledge-entry-launch");
  await panel.getByText("The revised launch plan is ready.", { exact: false }).waitFor();
  await panel.getByText("Service-level objective", { exact: true }).waitFor();
  await panel.getByText("セキュリティ責任者", { exact: true }).waitFor();
  await panel.getByText("Possible date: Jan 15, 2027", { exact: true }).waitFor();
  assert(!/Suggested|Protect|Needs review|Project knowledge/.test(await panel.innerText()));
  assert.equal(await panel.locator(".knowledge-conflict").count(), 1);
  assert.equal(await panel.getByRole("searchbox").count(), 0);
  assert.equal(await panel.getByRole("combobox").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Update from records" }).count(), 0);
  assert.equal(await launch.locator(".knowledge-entry-line time").count(), 0);
  await page.locator("#knowledge-entry-soon").getByText("Tomorrow", { exact: true }).waitFor();
  await page.locator("#knowledge-entry-overdue").getByText("2 days overdue", { exact: true }).waitFor();
  const avatarOf = (id) => panel.locator(`#knowledge-entry-${id} .avatar`);
  for (const [action, person] of [
    ["soon", "kenji"],
    ["launch", "alex"],
    ["waiting", "avery"],
  ]) {
    assert.equal(await avatarOf(action).innerText(), await avatarOf(person).innerText());
    assert.equal(await avatarOf(action).getAttribute("class"), await avatarOf(person).getAttribute("class"));
  }
  assert.equal(await avatarOf("blocked").count(), 0);
  const longDate = panel.locator("#knowledge-entry-action .knowledge-work-date time");
  const longDateLabel = new Date(offsetDate(17)).toLocaleDateString("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  assert.equal(await longDate.getAttribute("title"), longDateLabel);
  assert.match(await longDate.innerText(), /^[A-Z][a-z]{2} \d/);
  const estimate = page.locator("#knowledge-entry-estimate");
  assert.equal(await estimate.locator(".knowledge-change-dot").count(), 1);
  await estimate.locator(".knowledge-change summary").getByText("Jan 11, 2027").waitFor();
  const shot = (name) =>
    process.env.SHOTS && page.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
  await shot("knowledge-desktop");
  const overdue = page.getByRole("button", { name: "Overdue 1", exact: true });
  await overdue.click();
  assert.equal(await overdue.getAttribute("aria-pressed"), "true");
  assert.equal(await panel.locator("#knowledge-entry-waiting").count(), 0);
  await panel.getByText("Service-level objective", { exact: true }).waitFor();
  await overdue.click();
  const done = page.getByRole("button", { name: "Done 1", exact: true });
  await done.click();
  await panel.locator("#knowledge-actions").getByText("Share the review recording").waitFor();
  const risks = page.getByRole("button", { name: "Risks 1", exact: true });
  const beforeRisks = page.url();
  await risks.click();
  assert.equal(page.url(), beforeRisks);
  assert.equal(await risks.getAttribute("aria-pressed"), "true");
  assert.equal(await done.getAttribute("aria-pressed"), "false");
  await panel.locator("#knowledge-risks").getByText("The staging review could slip").waitFor();
  assert.equal(
    await panel.locator("#knowledge-actions, #knowledge-entry-decision, #knowledge-entry-question").count(),
    0,
  );
  await risks.click();
  assert.equal(await risks.getAttribute("aria-pressed"), "false");
  await panel.locator("#knowledge-actions").waitFor();
  const decisionDay = new Date(source.recordedAt).toISOString().slice(0, 10);
  await panel.locator(`#knowledge-entry-decision time[datetime="${decisionDay}"]`).waitFor();
  assert.equal(await panel.locator("#knowledge-entry-risk [data-tone=risk]").count(), 1);
  assert.equal(await panel.locator("#knowledge-entry-question [data-tone=question]").count(), 1);
  await shot("knowledge-decisions-risks");
  await page.locator(".listing").evaluate((listing) => {
    listing.scrollTop = 0;
  });
  await page.getByRole("button", { name: "Changes since last visit" }).click();
  const recent = page.getByRole("dialog", { name: "Changes since last visit" });
  await recent.getByRole("button", { name: "Send the implementation estimate" }).click();
  assert.equal(await recent.count(), 0);
  await launch.locator("summary").click();
  await launch.getByText("We agreed on January 10 for launch.", { exact: true }).waitFor();
  await launch.getByText(source.quote, { exact: true }).waitFor();
  await shot("knowledge-conflict");
  await launch.getByRole("link", { name: "Source: Product review, 0:41" }).click();
  await page.getByText(source.quote, { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, "#t=41.2");
  await page.getByRole("link", { name: "Back to project knowledge" }).click();
  await launch.getByRole("button", { name: "Use this version" }).waitFor();
  assert(await launch.evaluate((el) => el === document.activeElement));
  await launch.getByRole("button", { name: "Use this version" }).click();
  await launch.locator('.knowledge-entry-line time[datetime="2027-01-17"]').waitFor();
  assert.equal(writes[0], "accept");
  assert.equal(await launch.locator(".knowledge-conflict").count(), 0);
  await page
    .getByRole("button", { name: "Actions for SLO" })
    .evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.getByRole("button", { name: "Actions for SLO" }).click();
  assert.equal(await page.getByRole("menuitem", { name: "Add to project vocabulary" }).count(), 0);
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit entry" });
  assert.equal(await edit.getByText("Due date", { exact: true }).count(), 0);
  assert.equal(await edit.getByRole("textbox", { name: "Pronunciation" }).inputValue(), "ess el oh");
  await edit
    .getByRole("textbox", { name: "Aliases and other spellings" })
    .fill("Service Level Objective, target");
  await edit.getByRole("button", { name: "Save" }).click();
  await edit.waitFor({ state: "hidden" });
  assert.deepEqual(saves[0].aliases, ["Service Level Objective", "target"]);
  assert.equal(saves[0].pronunciation, "ess el oh");
  await page
    .getByRole("button", { name: "Actions for Confirm support availability" })
    .evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.getByRole("button", { name: "Actions for Confirm support availability" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await edit.getByText("Progress", { exact: true }).waitFor();
  await edit.getByRole("combobox", { name: "Progress" }).selectOption("blocked");
  await edit.getByRole("button", { name: "Save" }).click();
  await edit.waitFor({ state: "hidden" });
  assert.equal(saves[1].progress, "blocked");
  await page.getByRole("button", { name: "Add entry" }).click();
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Schedule support handover");
  await dialog.getByRole("button", { name: "Save" }).click();
  await page.getByText("Schedule support handover").waitFor();
  await page.getByRole("button", { name: "Knowledge settings" }).click();
  const settings = page.getByRole("dialog", { name: "Knowledge settings" });
  await settings.getByRole("button", { name: "Update from records" }).waitFor();
  await shot("knowledge-settings");
  await settings.getByRole("button", { name: "Update from records" }).click();
  await settings.getByText("Updating knowledge…", { exact: true }).waitFor();
  await settings.getByRole("button", { name: "Stop update" }).click();
  await settings.getByRole("button", { name: "Update from records" }).waitFor();
  assert.deepEqual(writes, ["accept", "save", "save", "save", "update", "stop"]);
  assert.deepEqual(errors, []);
  await settings.getByRole("button", { name: "Close" }).click();
  for (const width of [1440, 1024, 820, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 820 });
    assert(
      await page.locator(".listing").evaluate((el) => el.scrollWidth <= el.clientWidth),
      `Knowledge should fit a ${width}px viewport`,
    );
  }

  const overdueRow = page.locator("#knowledge-entry-overdue");
  await overdueRow.getByRole("button", { name: "Show more" }).click();
  await overdueRow.getByText("Check each login flow. ".repeat(8).trim()).waitFor();
  await overdueRow.getByRole("button", { name: "Show less" }).click();
  for (const name of ["Pause until mentioned", "Defer until tomorrow", "Defer for a week"]) {
    await overdueRow.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await overdueRow.getByRole("button", { name: /Actions for/ }).click();
    await page.getByRole("menuitem", { name }).click();
    await page.getByText("Paused and deferred (1)").click();
    assert.equal(await overdue.count(), 0);
    await overdueRow.getByRole("button", { name: /Resume/ }).click();
    await overdue.waitFor();
  }
  await page.getByRole("button", { name: "Mark Verify the acceptance script as done" }).click();
  await page.getByRole("button", { name: "Done 2", exact: true }).waitFor();
  assert.equal(saves.at(-1).status, "resolved");
  assert.equal(saves.at(-1).owner, "Céline Moreau");
  assert.equal(await overdue.count(), 0);

  const large = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
    timezoneId: "UTC",
  });
  large.setDefaultTimeout(5000);
  const extra = [
    ...Array.from({ length: 180 }, (_, n) => ({
      id: "record-" + n,
      title: "Release " + n,
      detail: "Release schedule",
    })),
    {
      id: "agreed",
      title: "Orion registration",
      detail: "Keep the approved wording.",
      locked: true,
      history: [{ ...entries[1], title: "Original wording" }],
    },
    { id: "draft", kind: "scope", title: "Ｏｒｉｏｎ import", status: "proposed" },
    { id: "orion-risk", kind: "risk", title: "Transfer timeout", detail: "Orion batch import" },
    { id: "glossary", kind: "term", title: "配信管理", aliases: ["通知登録"] },
    { id: "test-ja", title: "配信管理の試験" },
    { id: "test-alias", kind: "question", title: "通知登録の期限" },
    { id: "archived", kind: "action", title: "Orion archived", status: "resolved" },
    { id: "paused", kind: "action", title: "Orion paused", pausedAt: now },
    { id: "deferred", kind: "action", title: "Orion deferred", deferredUntil: offsetDate(2) },
    { id: "hidden", title: "Orion hidden", dismissed: true },
  ].map((fields) => ({ ...entries.find((e) => e.kind === "decision"), ...fields }));
  const installed = await fixture(large, true, extra);
  const url = "https://workspace.test/folders/project/knowledge";
  await large.goto(url);
  const directory = large.locator(".knowledge-directory");
  const see = async (name) => {
    if (process.env.SHOTS) await large.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
  };
  await directory.getByRole("button", { name: "Orion 3 entries" }).waitFor();
  assert.equal(await large.locator(".knowledge-entry:visible").count(), 1);
  await see("topics");
  await directory.getByRole("button", { name: "配信管理 2 entries" }).click();
  await large.getByText("通知登録の期限").waitFor();
  await large.getByRole("button", { name: "Topics", exact: true }).click();
  await directory.getByRole("button", { name: "Orion 3 entries" }).click();
  await large.getByRole("region", { name: "Proposals" }).getByText("Ｏｒｉｏｎ import").waitFor();
  await large.getByRole("region", { name: "Decisions" }).getByText("Keep the approved wording.").waitFor();
  await large.getByRole("region", { name: "Risks" }).getByText("Transfer timeout").waitFor();
  await see("topic");
  await large.getByRole("button", { name: "Explore all" }).click();
  const results = large.locator(".knowledge-result");
  assert.equal(await results.count(), 25);
  await large.getByRole("button", { name: "Show more", exact: true }).click();
  assert.equal(await results.count(), 50);
  const search = large.getByRole("searchbox", { name: "Search knowledge" });
  await search.fill("orion");
  assert.equal(await results.count(), 3);
  await see("explorer");
  await large.getByRole("button", { name: "View as topic" }).click();
  await large.getByRole("region", { name: "Proposals" }).getByText("Ｏｒｉｏｎ import").waitFor();
  await large.getByRole("region", { name: "Risks" }).getByText("Transfer timeout").waitFor();
  await large.getByRole("button", { name: "List results" }).click();
  assert.equal(await search.inputValue(), "orion");
  const status = large.getByRole("combobox", { name: "All statuses" });
  await status.selectOption("tentative");
  assert.equal(await results.count(), 1);
  await status.selectOption("resolved");
  await results.getByText("Orion archived").waitFor();
  await status.selectOption("current");
  await large.getByRole("combobox", { name: "All types" }).selectOption("decision");
  await results.click();
  const drawer = large.getByRole("dialog", { name: "Decision", exact: true });
  await drawer.getByText("Keep the approved wording.").waitFor();
  await drawer.getByText(source.quote).waitFor();
  await drawer.getByRole("button", { name: /Actions for Orion/ }).click();
  await large.getByRole("menuitem", { name: "Allow updates from meetings" }).waitFor();
  await large.getByRole("menuitem", { name: "View history" }).click();
  await large.getByText("Original wording").waitFor();
  await large.keyboard.press("Escape");
  await large.keyboard.press("Escape");
  await search.waitFor();
  await large.getByRole("button", { name: "Clear filters" }).click();
  for (const width of [390, 320]) {
    await large.setViewportSize({ width, height: 820 });
    assert(await large.locator(".listing").evaluate((el) => el.scrollWidth <= el.clientWidth));
  }
  await large.getByRole("button", { name: "Topics", exact: true }).click();
  await large.getByText("Paused and deferred (2)").click();
  await large.getByText("Orion deferred").waitFor();
  await large.getByText("Orion paused").waitFor();
  await large.getByRole("button", { name: "Knowledge settings" }).click();
  await large.getByText("Hidden entries").click();
  await large.getByText("Orion hidden").waitFor();
  await large.getByRole("button", { name: "Close", exact: true }).click();
  await large.goto(url + "#entry=record-169");
  await large.reload();
  await large.getByRole("dialog").getByText("Release 169", { exact: true }).waitFor();
  assert.deepEqual(installed.writes, []);
  await large.close();

  const mobile = await browser.newPage({
    viewport: { width: 360, height: 820 },
    locale: "ja-JP",
    timezoneId: "UTC",
    hasTouch: true,
  });
  await mobile.addInitScript(() => {
    localStorage.setItem("openmimi-prefs", JSON.stringify({ lang: "ja", theme: "dark" }));
  });
  await fixture(mobile, false);
  await mobile.goto("https://workspace.test/folders/project/knowledge");
  await mobile.getByRole("heading", { name: "現在の状況" }).waitFor();
  assert.equal(await mobile.getByRole("button", { name: "項目を追加" }).count(), 0);
  assert.equal(await mobile.getByRole("button", { name: "ナレッジの設定" }).count(), 0);
  assert.equal(await mobile.getByRole("button", { name: /を完了にする$/ }).count(), 0);
  await mobile.getByText("記録によって期限が異なります").waitFor();
  assert(await mobile.locator(".listing").evaluate((el) => el.scrollWidth <= el.clientWidth));
  if (process.env.SHOTS)
    await mobile.screenshot({ path: process.env.SHOTS + "/knowledge-mobile-ja-dark.png" });
  const row = mobile.locator("#knowledge-entry-launch");
  await row.locator("summary").click();
  await row.getByRole("heading", { name: "別の記録" }).waitFor();
  assert.equal(await row.getByRole("button", { name: "この内容を使う" }).count(), 0);
});
