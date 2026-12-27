import assert from "node:assert/strict";
import { withBrowser } from "./helpers/browser.mjs";
import { homeFixtures } from "./fixtures/home.mjs";

const origin = "https://workspace.test";
const path = "/api/ai-settings";
const demoKey = "fixture-only-not-a-real-api-key";
const language = ["minutes", "ask", "insights", "translate", "knowledge"];
const originalSettings = {
  rev: 2,
  encryptedStorage: true,
  connections: [
    { id: "workers", name: "Workers AI", protocol: "workers", url: "", managed: false },
    { id: "openai", name: "OpenAI", protocol: "responses", url: "https://api.openai.com/v1", managed: false },
    {
      id: "knowledge",
      name: "Project AI",
      protocol: "chat",
      url: "https://knowledge.example.test/v1",
      managed: false,
    },
    { id: "elevenlabs", name: "ElevenLabs", protocol: "elevenlabs", url: "", managed: false },
    {
      id: "custom-lang",
      name: "Team router",
      protocol: "chat",
      url: "https://router.example.test/v1",
      managed: true,
    },
  ],
  routes: {},
  defaults: {
    ...Object.fromEntries(
      language.map((feature) => [feature, { connection: "openai", model: "gpt-fixture" }]),
    ),
    knowledge: { connection: "knowledge", model: "fixture/knowledge", effort: "medium" },
    speech: { connection: "workers", model: "@cf/deepgram/nova-3" },
  },
};

async function fixture(page, sessionOptions = {}, options = {}) {
  const fixtures = homeFixtures();
  const session = Object.assign(fixtures["/api/session"], {
    accounts: true,
    firstAdmin: true,
    admin: true,
    speech: "cloudflare",
    liveSpeech: false,
    summaries: true,
    ...sessionOptions,
  });
  const state = Object.assign(structuredClone(originalSettings), options);
  let reading = 0,
    refreshes = 0,
    nextConnection = 1;
  const writes = [],
    tests = [];
  await page.addInitScript(() => {
    localStorage.setItem("openmimi-microphone-reminder", String(Date.now() + 30 * 60 * 1000));
    const original = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor) =>
      descriptor.name === "microphone"
        ? Promise.resolve(Object.assign(new EventTarget(), { state: "granted" }))
        : original(descriptor);
  });
  await page.route("**/*", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + pathname });
    if (pathname === "/api/session") {
      refreshes++;
      return route.fulfill({ json: session });
    }
    if (pathname === "/api/workspace" && route.request().method() === "PATCH") {
      Object.assign(session.workspace, route.request().postDataJSON());
      return route.fulfill({ status: 204 });
    }
    if (pathname === path) {
      const request = route.request();
      if (request.method() === "GET") {
        reading++;
        return route.fulfill({ json: state });
      }
      const { rev, ...change } = request.postDataJSON();
      if (rev !== state.rev)
        return route.fulfill({
          status: 409,
          json: { error: "AI settings changed. Reload the page and try again." },
        });
      if (change.op === "test") {
        tests.push(change);
        return route.fulfill({ json: { ms: 215 } });
      }
      writes.push(change);
      if (change.op === "routes") {
        state.routes = change.routes;
        session.liveSpeech = Boolean(state.routes.live || state.routes.speech?.connection === "elevenlabs");
      }
      if (change.op === "connection") {
        const { id, name, protocol, url } = change;
        const existing = state.connections.find((item) => item.id === id);
        const value = { id: id ?? `added-${nextConnection++}`, name, protocol, url, managed: true };
        if (existing) Object.assign(existing, value);
        else state.connections.push(value);
      }
      if (change.op === "remove") state.connections = state.connections.filter(({ id }) => id !== change.id);
      state.rev++;
      return route.fulfill({ json: state });
    }
    if (pathname.startsWith("/api/")) return route.fulfill({ json: fixtures[pathname] ?? [] });
    return route.fulfill({ path: "dist/index.html" });
  });
  return { state, writes, tests, reads: () => reading, refreshes: () => refreshes };
}

await withBrowser(async (browser) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, locale: "en-US" });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const fixtureState = await fixture(page);
  const { state, writes, tests } = fixtureState;
  const shot = (name) =>
    process.env.SHOTS && page.screenshot({ path: process.env.SHOTS + "/" + name + ".png" });
  await page.goto(origin + "/settings/workspace-preferences");
  const auto = page.getByRole("switch", { name: "Automatic knowledge updates for new projects" });
  assert.equal(await auto.isChecked(), true);
  await auto.click();
  await page
    .getByRole("switch", { name: "Automatic knowledge updates for new projects", checked: false })
    .waitFor();
  await page.reload();
  assert.equal(await auto.isChecked(), false);
  await page.getByRole("link", { name: "Open AI models" }).click();
  await page.getByRole("heading", { name: "AI models", exact: true }).waitFor();
  const row = (name) =>
    page
      .locator(".ai-route-list li")
      .filter({ has: page.getByRole("button", { name: "Edit " + name, exact: true }) });
  const editor = (name) => page.getByRole("dialog", { name: "Edit " + name, exact: true });
  await row("Workspace default").getByText("Server defaults", { exact: true }).waitFor();
  await row("Project knowledge").getByText("fixture/knowledge", { exact: true }).waitFor();
  await row("Real-time transcription").getByText("Unavailable", { exact: true }).waitFor();
  await shot("ai-settings-desktop");

  await page.getByRole("button", { name: "Edit Workspace default", exact: true }).click();
  const defaultEditor = editor("Workspace default");
  await defaultEditor.getByRole("combobox", { name: "Connection" }).selectOption("custom-lang");
  await defaultEditor.getByRole("textbox", { name: "Model ID" }).fill("example/deep-model");
  await defaultEditor.getByRole("textbox", { name: "Reasoning effort", exact: false }).fill("max");
  await defaultEditor.getByText("The provider may charge for it.", { exact: false }).waitFor();
  await defaultEditor.getByRole("button", { name: "Test", exact: true }).click();
  await defaultEditor.getByRole("status").getByText("Test passed · 215 ms", { exact: true }).waitFor();
  assert.equal(writes.length, 0);
  assert.deepEqual(tests[0], {
    op: "test",
    feature: "minutes",
    route: { connection: "custom-lang", model: "example/deep-model", effort: "max" },
  });
  await shot("ai-settings-route");
  await defaultEditor.getByRole("button", { name: "Save", exact: true }).click();
  await row("Project knowledge").getByText("example/deep-model", { exact: true }).waitFor();
  assert.equal(
    await row("Meeting minutes").getByText("Team router · Workspace default · Effort max").count(),
    1,
  );
  assert.equal(await page.getByRole("button", { name: "Remove connection Team router" }).count(), 0);
  assert(fixtureState.refreshes() >= 2);

  await page.getByRole("button", { name: "Edit Project knowledge" }).click();
  const knowledge = editor("Project knowledge");
  await knowledge.getByRole("combobox", { name: "Connection" }).selectOption("workers");
  await knowledge.getByRole("textbox", { name: "Model ID" }).fill("@cf/test/knowledge");
  await knowledge.getByRole("textbox", { name: "Reasoning effort", exact: false }).fill("xhigh");
  await knowledge.getByRole("button", { name: "Test", exact: true }).click();
  await knowledge.getByRole("status").getByText("Test passed · 215 ms", { exact: true }).waitFor();
  await knowledge.getByRole("button", { name: "Save", exact: true }).click();
  await row("Project knowledge").getByText("@cf/test/knowledge", { exact: true }).waitFor();
  assert.equal(tests.at(-1).feature, "knowledge");
  assert.equal(tests.at(-1).route.effort, "xhigh");
  await page.getByRole("button", { name: "Edit Project knowledge" }).click();
  await knowledge.getByRole("button", { name: "Use workspace default" }).click();
  await row("Project knowledge").getByText("example/deep-model", { exact: true }).waitFor();
  assert.equal(state.routes.knowledge, undefined);
  assert.equal(state.routes.default.connection, "custom-lang");

  await page.getByRole("button", { name: "Edit Transcription", exact: true }).click();
  const speech = editor("Transcription");
  const speechModel = speech.getByRole("textbox", { name: "Model ID", exact: false });
  assert.equal(await speechModel.getAttribute("readonly"), "");
  assert.equal(await speech.getByRole("button", { name: "Test", exact: true }).count(), 0);
  await speech.getByRole("combobox", { name: "Connection" }).selectOption("elevenlabs");
  await speechModel.fill("scribe_fixture");
  await speech.getByRole("button", { name: "Save", exact: true }).click();
  await row("Real-time transcription").getByText("scribe_v3_live", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Edit Real-time transcription", exact: true }).click();
  const live = editor("Real-time transcription");
  assert.deepEqual(
    await live.getByRole("combobox", { name: "Connection" }).locator("option").allTextContents(),
    ["ElevenLabs"],
  );
  assert.equal(await live.getByRole("button", { name: "Test", exact: true }).count(), 0);
  await live.getByRole("textbox", { name: "Model ID" }).fill("scribe_fixture_live");
  await live.getByRole("button", { name: "Save", exact: true }).click();
  await row("Real-time transcription").getByText("scribe_fixture_live", { exact: true }).waitFor();

  await page.getByRole("button", { name: "Add connection", exact: true }).click();
  const connection = page.getByRole("dialog", { name: "Add connection", exact: true });
  await connection.getByRole("textbox", { name: "Name", exact: true }).fill("Demo connection");
  await connection.getByRole("combobox", { name: "Protocol" }).selectOption("chat");
  await connection
    .getByRole("textbox", { name: "Base URL", exact: true })
    .fill("https://api.example.test/v1?secret=example");
  await connection.locator("input[type=password]").fill(demoKey);
  await connection.getByRole("button", { name: "Save connection" }).click();
  await connection.getByRole("alert").getByText("Enter a public HTTPS base URL", { exact: false }).waitFor();
  await connection
    .getByRole("textbox", { name: "Base URL", exact: true })
    .fill("https://api.example.test/v1");
  await connection.getByRole("button", { name: "Save connection" }).click();
  await page.getByRole("button", { name: "Edit connection Demo connection" }).waitFor();
  assert.equal(writes.at(-1).key, demoKey);
  await page.getByRole("button", { name: "Edit connection Demo connection" }).click();
  const edit = page.getByRole("dialog", { name: "Edit connection", exact: true });
  assert.equal(await edit.locator("input[type=password]").inputValue(), "");
  await edit.getByRole("textbox", { name: "Base URL", exact: true }).fill("https://new.example.test/v1");
  assert(await edit.getByRole("button", { name: "Save connection" }).isDisabled());
  await edit.getByText("Enter the API key again", { exact: false }).waitFor();
  await shot("ai-settings-connection");
  await edit.locator("input[type=password]").fill(demoKey);
  await edit.getByRole("button", { name: "Save connection" }).click();
  await page.getByText("https://new.example.test/v1", { exact: true }).waitFor();
  assert.equal(writes.at(-1).key, demoKey);
  await page.getByRole("button", { name: "Remove connection Demo connection" }).click();
  await page
    .getByRole("dialog", { name: "Remove connection?" })
    .getByRole("button", { name: "Remove connection" })
    .click();
  await page.getByText("Demo connection", { exact: true }).waitFor({ state: "hidden" });

  await page.goto(origin + "/settings/preferences");
  const livePreference = page.getByRole("switch", { name: "Real-time transcription" });
  await livePreference.waitFor();
  assert.equal(await livePreference.getAttribute("aria-disabled"), null);
  assert.deepEqual(errors, []);
  await page.goto(origin + "/settings/ai");
  await page.getByRole("heading", { name: "Language models" }).waitFor();
  for (const width of [1440, 1024, 820, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    assert(
      await page.locator(".settings > main").evaluate((el) => el.scrollWidth <= el.clientWidth),
      `AI settings should fit a ${width}px viewport`,
    );
  }

  for (const options of [{ admin: false }, { firstAdmin: false }]) {
    const restricted = await browser.newPage();
    const noAccess = await fixture(restricted, options);
    await restricted.goto(origin + "/settings/ai");
    await restricted.getByRole("heading", { name: "AI settings are restricted" }).waitFor();
    assert.equal(noAccess.reads(), 0);
    await restricted.close();
  }
  const mobile = await browser.newPage({
    viewport: { width: 360, height: 850 },
    locale: "ja-JP",
    hasTouch: true,
  });
  await mobile.addInitScript(() => {
    localStorage.setItem("openmimi-prefs", JSON.stringify({ lang: "ja", theme: "dark" }));
  });
  await fixture(mobile, { accounts: false, firstAdmin: false, admin: true }, { encryptedStorage: false });
  await mobile.goto(origin + "/settings/ai");
  await mobile.getByRole("heading", { name: "AI モデル", exact: true }).waitFor();
  await mobile.getByRole("heading", { name: "音声モデル", exact: true }).waitFor();
  assert.equal(await mobile.getByRole("button", { name: "接続を追加" }).count(), 0);
  await mobile.getByText("ENCRYPTION_KEY", { exact: false }).waitFor();
  assert(await mobile.locator(".settings > main").evaluate((el) => el.scrollWidth <= el.clientWidth));
  if (process.env.SHOTS)
    await mobile.screenshot({ path: process.env.SHOTS + "/ai-settings-mobile-ja-dark.png" });
});
