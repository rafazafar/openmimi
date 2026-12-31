import assert from "node:assert/strict";
import { homeFixtures, origin, serveWorkspace } from "./fixtures/home.mjs";
import { withBrowser } from "./helpers/browser.mjs";

const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const error = (message) => ({ status: 503, json: { error: message } });

async function checkRules(page, data) {
  const rules = (data["/api/rules"] = []);
  let offline = true,
    rejectChange = true,
    missingCount = true;
  await serveWorkspace(page, data, (request, path) => {
    if (path === "/api/rules") {
      if (request.method() === "POST") {
        rules.push({ ...request.postDataJSON(), id: String(rules.length + 1), createdAt: Date.now() });
        return { status: 201, json: { id: rules.at(-1).id } };
      }
      if (offline) return error("Rules unavailable");
    }
    if (path === "/api/rules/count") {
      if (missingCount) return error("Preview unavailable");
      return { json: { count: request.postDataJSON().body.folder ? 1 : 2 } };
    }
    if (path === "/api/rules/1") {
      if (rejectChange) return error("Change failed");
      if (request.method() === "DELETE") rules.shift();
      else Object.assign(rules[0], request.postDataJSON());
      return { status: 204 };
    }
  });
  await page.goto(origin + "/settings/automations");
  await page.getByText("Rules unavailable").waitFor();
  offline = false;
  await button(page, "Try again").click();
  await button(page, "Create automation").click();
  const flow = dialog(page, "Create automation");
  const create = button(flow, "Create automation");
  assert(await create.isDisabled());
  await flow.getByRole("combobox", { name: "Trigger when" }).selectOption("done");
  await button(flow, "Add a condition").click();
  await flow.getByRole("menuitem", { name: "Mentions any of these words" }).click();
  assert(await create.isDisabled());
  await flow.getByRole("textbox", { name: "Mentions any of these words" }).fill("team, release、team");
  await flow.getByRole("combobox", { name: "Action type" }).selectOption("folder");
  await flow.getByRole("combobox", { name: "Project or folder" }).selectOption("nested");
  await create.click();
  await button(dialog(page, "Activate this automation?"), "Save only").click();
  const toggle = page.getByRole("switch", { name: "Turn on New automation" });
  await toggle.waitFor();
  assert.deepEqual(rules[0].body.words, ["team", "release"]);
  assert.equal(rules[0].body.folder, "nested");
  assert.equal(rules[0].body.minutes, false);
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await toggle.click();
  await page.getByText("Change failed", { exact: true }).waitFor();
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  rejectChange = false;
  await toggle.click();
  await page.locator(".rules .state .active").waitFor();
  await button(page, "Edit New automation").click();
  const editing = dialog(page, "Edit automation");
  assert.equal(
    await editing.getByRole("textbox", { name: "Mentions any of these words" }).inputValue(),
    "team, release",
  );
  await editing.getByRole("combobox", { name: "Trigger when" }).selectOption("inside");
  assert.equal(await editing.getByRole("combobox", { name: "Action type" }).inputValue(), "minutes");
  await editing.getByRole("combobox", { name: "Project or folder" }).selectOption("project");
  await button(editing, "Save").click();
  await editing.waitFor({ state: "detached" });
  assert.equal(rules[0].enabled, true);
  assert.equal(rules[0].body.folder, null);
  assert.equal(rules[0].body.inside, "project");
  await button(page, "Delete New automation").click();
  await button(page.getByRole("dialog"), "Delete").click();
  await toggle.waitFor({ state: "detached" });
  await page.getByRole("tab", { name: "Auto-deletion rules" }).click();
  await button(page, "Create rule").click();
  const sweep = dialog(page, "New auto-deletion rule");
  await sweep.getByText("Preview unavailable").waitFor();
  missingCount = false;
  await button(sweep, "Try again").click();
  await sweep.getByText(/2 records will move/).waitFor();
  await sweep.getByRole("combobox", { name: "Where" }).selectOption("nested");
  await sweep.getByText(/1 record will move/).waitFor();
  await button(sweep, "Create").click();
  await sweep.waitFor({ state: "detached" });
  assert.deepEqual(rules[0].body, { kind: "sweep", what: "records", folder: "nested", days: 90 });
}

async function checkCalendar(page, data) {
  const calendar = data["/api/calendar"];
  const event = {
    id: "google:design",
    title: "Design review",
    start: Date.now() + 300000,
    end: Date.now() + 3600000,
    join: "https://meet.google.com/abc-defg-hij",
    folderId: "project",
  };
  calendar.events = [event];
  calendar.rules = [];
  let retry = true,
    autoJoin,
    selected;
  await serveWorkspace(page, data, (request, path) => {
    if (path === "/api/calendar" && retry) return error("Calendar offline");
    if (path === "/api/calendar/autojoin") {
      autoJoin = request.postDataJSON();
      event.autoJoin = autoJoin.enabled;
      return { status: 204 };
    }
    if (path === "/api/calendar/rules") {
      if (request.method() === "POST") {
        calendar.rules.push({ id: "one", ...request.postDataJSON() });
        return { json: { id: "one" } };
      }
      return { json: calendar.rules };
    }
    if (path === "/api/calendar/google/calendars") {
      if (request.method() === "PUT") {
        selected = request.postDataJSON();
        return { status: 204 };
      }
      return {
        json: [
          { id: "work", name: "Work", main: true, on: true },
          { id: "team", name: "Team", on: false },
        ],
      };
    }
  });
  await page.goto(origin + "/events");
  await page.getByText("Calendar offline").waitFor();
  retry = false;
  await button(page, "Try again").click();
  const row = page.locator("li.event", { hasText: event.title });
  await button(row, "Record").click();
  const recording = page.getByRole("dialog");
  await recording.getByText(event.title).waitFor();
  assert.equal(await recording.getByRole("button", { name: /Save to/ }).innerText(), "Design");
  await button(recording, "Cancel").click();
  await row.getByRole("switch", { name: "Auto-join Design review" }).click();
  await row.getByRole("switch", { checked: true }).waitFor();
  assert.deepEqual(autoJoin, { eventId: event.id, enabled: true, folderId: "project" });
  await button(page, "Routing rules").click();
  const routing = dialog(page, "Calendar routing rules");
  const add = button(routing, "Add rule");
  assert(await add.isDisabled());
  await routing.getByRole("textbox", { name: "Event title contains" }).fill("Design");
  await add.click();
  await routing.locator("li", { hasText: "Design" }).waitFor();
  assert.equal(calendar.rules[0].mode, "remind");
  await button(routing, "Done").click();
  await page.getByRole("link", { name: "Manage calendars" }).click();
  await button(page, "Choose calendars").click();
  const choose = dialog(page, "Choose calendars");
  await choose.getByRole("checkbox", { name: /Work/ }).uncheck();
  assert(await button(choose, "Save").isDisabled());
  await choose.getByRole("checkbox", { name: "Team" }).check();
  await button(choose, "Save").click();
  await page.getByText("Saved.", { exact: true }).waitFor();
  assert.deepEqual(selected, { ids: ["team"] });
}

async function checkRecording(page, data) {
  const session = data["/api/session"];
  session.me.settings.live = true;
  session.me.settings.recordingPins = ["url", "screen", "upload"];
  await serveWorkspace(page, data);
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      throw new Error("Screen unavailable");
    };
  });
  const live = page.getByRole("switch", { name: "Real-time transcription" });
  await page.goto(origin + "/settings/preferences");
  assert.equal(await live.getAttribute("aria-checked"), "true");
  await page.goto(origin);
  const link = dialog(page, "Transcribe from URL");
  const transcribe = button(link, "Start transcription");
  const video = "https://youtu.be/abcdefghijk";
  await button(page, "Transcribe from a URL").click();
  await link.getByRole("textbox").fill(video);
  await link.getByText(/YouTube and TikTok links need/).waitFor();
  assert(await transcribe.isDisabled());
  await link.getByRole("textbox").fill("https://example.test/file.mp3");
  assert(await transcribe.isEnabled());
  await button(link, "Cancel").click();
  await button(page, "Record the screen").click();
  const screen = dialog(page, "Record screen");
  assert(await screen.getByRole("radio", { name: "Screen only" }).isChecked());
  await button(screen, "Start recording").click();
  await screen.getByText("Screen unavailable").waitFor();
  assert(await button(screen, "Start recording").isEnabled());
  await button(screen, "Cancel").click();
  await button(page, "Upload a file").click();
  const upload = dialog(page, "Upload & transcribe");
  const file = upload.locator('input[type="file"]');
  const send = button(upload, "Transcribe");
  const audio = { name: "audio.mp3", mimeType: "audio/mpeg" };
  await file.setInputFiles({ ...audio, buffer: Buffer.alloc(0) });
  await upload.getByText("This file is empty.").waitFor();
  assert(await send.isDisabled());
  await file.setInputFiles({ ...audio, buffer: Buffer.from("fixture") });
  assert(await send.isEnabled());
  await button(upload, "Cancel").click();
  Object.assign(session, { speech: "elevenlabs", liveSpeech: false });
  await page.goto(origin + "/settings/preferences");
  assert.equal(await live.getAttribute("aria-checked"), "false");
  assert.equal(await live.getAttribute("aria-disabled"), "true");
  await page.goto(origin);
  await button(page, "Transcribe from a URL").click();
  await link.getByRole("textbox").fill(video);
  assert(await transcribe.isEnabled());
}

await withBrowser(async (browser) => {
  for (const check of [checkRules, checkCalendar, checkRecording]) {
    const page = await browser.newPage({
      locale: "en-US",
      permissions: ["microphone"],
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const data = homeFixtures();
    Object.assign(data["/api/session"], { summaries: true, speech: "cloudflare", liveSpeech: true });
    data["/api/folders"].push({ id: "nested", name: "Release", parentId: "project", level: 2, root: false });
    try {
      await check(page, data);
    } finally {
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
});
console.log("Automation, calendar, recording and speech provider checks passed.");
