import { withBrowser, recorderPage } from "../helpers/browser.mjs";
import { session as makeSession } from "../factories/user.mjs";
import { checkPlaudLibrary } from "./plaud-library.mjs";
// Run after npm run build with node test/recorders/browser.mjs.
// Playwright serves the app and synthetic API responses without a running Worker.
import assert from "node:assert/strict";

await withBrowser(async (browser) => {
  const { page, errors } = await recorderPage(browser, 5000);
  const device = {
    managedBy: "user",
    provider: "omi",
    id: "device",
    label: "Desk",
    paths: ["omi-gatt"],
    revision: 1,
    options: { audioHosts: [] },
    status: "untested",
  };
  const legacy = { managedBy: "env", provider: "clip", id: "offline", label: "Offline", paths: [] };
  const bridge = {
    ...device,
    id: "bridge",
    label: "Bridge",
    provider: "onemira",
    paths: ["onemira-okf"],
    bridgeEligible: true,
    hasBridgeToken: false,
  };
  const issuance = [],
    reservations = [],
    rotations = [],
    disconnects = [];
  const sources = [device, legacy, bridge];
  const session = makeSession();
  const url = "https://mimi.test/api/hooks/recorders/omi/wh_test",
    uid = "a+b&c";
  const release = Promise.withResolvers();
  const retryPlaud = Promise.withResolvers();
  let failed = false;
  const uploads = [],
    syncs = [],
    plaudOAuthCalls = [];
  const snap = async (name) => {
    if (process.env.SHOTS)
      await page.screenshot({ path: process.env.SHOTS + "/" + name + ".png", animations: "disabled" });
  };
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/recorders") return route.fulfill({ path: "dist/index.html" });
    if (path.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + path });
    if (path === "/api/session") return route.fulfill({ json: session });
    if (path === "/api/folders")
      return route.fulfill({
        json: [
          { id: "shared", name: "Shared project", parentId: null, ownerId: null, level: 2, root: true },
          { id: "other", name: "Other owner", parentId: null, ownerId: "2", level: 2, root: true },
        ],
      });
    if (path === "/api/recorders")
      return failed ? route.fulfill({ status: 503 }) : route.fulfill({ json: { adapters: [], sources } });
    const revision = route.request().headers()["if-match"];
    if (path === "/api/recorders/new-omi/import") {
      uploads.push(route.request().postDataJSON());
      if (uploads.length === 1) return route.fulfill({ status: 409, json: { code: "unavailable" } });
      return route.fulfill({ json: { status: "created", id: "demo" } });
    }
    if (path === "/api/recorders/connections/cloud/test")
      return route.fulfill({ json: { checked: "vendor" } });
    if (path === "/api/recorders/cloud/sync") {
      syncs.push(route.request().postDataJSON().selection);
      return route.fulfill({ json: { job: "cloud-job" } });
    }
    if (path === "/api/recorders/jobs/cloud-job")
      return route.fulfill({
        json: {
          state: "done",
          result:
            syncs.length === 1
              ? { items: [{ id: "first", status: "created" }], next: "second" }
              : { items: [] },
        },
      });
    if (path === "/api/recorders/bridge/import")
      return route.fulfill({ json: { id: "notes", status: "created" } });
    if (path === "/api/recorders/connections/cloud" && route.request().method() === "DELETE") {
      sources.splice(
        sources.findIndex((s) => s.id === "cloud"),
        1,
      );
      return route.fulfill({ status: 204 });
    }
    if (path === "/api/recorders/device/import") {
      const body = route.request().postDataJSON();
      reservations.push(body);
      if (body.expectedFolderId !== device.folderId)
        return route.fulfill({ status: 409, json: { code: "configuration_changed" } });
      return route.fulfill({
        status: 201,
        json: { id: "meeting", status: "pending", claim: "claim", partSize: 1024 },
      });
    }
    if (path === "/api/recorders/device/uploads/meeting/parts/1") {
      assert.equal(route.request().postDataBuffer().toString("ascii", 0, 4), "RIFF");
      return route.fulfill({ json: { partNumber: 1, etag: "test" } });
    }
    if (path === "/api/recorders/device/uploads/meeting/finish")
      return route.fulfill({ json: { id: "meeting", status: "created" } });
    if (path === "/api/recorders/connections") {
      const input = route.request().postDataJSON();
      if (input.paths.includes("omi-gatt")) {
        const connection = { ...device, ...input, id: "new-omi" };
        sources.push(connection);
        return route.fulfill({ status: 201, json: { connection } });
      }
      const connection = {
        ...device,
        ...input,
        id: "push",
        revision: 1,
        hasWebhookSecret: true,
        webhookUrl: null,
      };
      sources.push(connection);
      return route.fulfill({
        status: 201,
        json: { connection, webhookUrl: url, webhookSecret: "initial-secret" },
      });
    }
    if (path === "/api/recorders/connections/push/rotate-webhook") {
      rotations.push(revision);
      sources.find((s) => s.id === "push").revision++;
      return route.fulfill({ json: { webhookUrl: url, webhookSecret: "rotated-secret" } });
    }
    if (path === "/api/recorders/connections/bridge") {
      disconnects.push(revision);
      assert.notEqual(revision, `"${bridge.revision}"`);
      return route.fulfill({ status: 409, json: { code: "stale_connection" } });
    }
    if (path === "/api/recorders/connections/bridge/bridge-token") {
      if (route.request().method() === "DELETE") {
        bridge.revision++;
        bridge.hasBridgeToken = false;
        return route.fulfill({ status: 204 });
      }
      issuance.push({ ...route.request().postDataJSON(), revision });
      bridge.revision++;
      if (!bridge.hasBridgeToken) {
        Object.assign(bridge, { hasBridgeToken: true, bridgeTokenCreatedAt: Date.now() });
        return route.fulfill({ status: 409, json: { code: "stale_connection" } });
      }
      bridge.label = "Updated bridge";
      return route.fulfill({ json: { bridgeToken: "replacement-proof" } });
    }
    if (path === "/api/recorders/connections/device") {
      await release.promise;
      Object.assign(device, {
        options: { ...device.options, uid },
        paths: ["omi-gatt", "omi-push"],
        hasWebhookSecret: true,
        webhookUrl: url,
      });
      return route.fulfill({
        json: { connection: device, webhookUrl: url, webhookSecret: "one-time-proof" },
      });
    }
    if (path === "/api/integrations/plaud/plaud-oauth/sync") {
      plaudOAuthCalls.push("sync");
      if (plaudOAuthCalls.length === 2) await retryPlaud.promise;
      const plaud = sources.find((s) => s.id === "plaud-oauth");
      if (plaud) plaud.status = "syncing";
      return route.fulfill({ status: 202, json: { jobId: "plaud-job", status: "syncing" } });
    }
    if (path === "/api/integrations/plaud/plaud-oauth/disconnect") {
      plaudOAuthCalls.push("disconnect");
      const idx = sources.findIndex((s) => s.id === "plaud-oauth");
      if (idx >= 0) sources.splice(idx, 1);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: [] });
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value) => {
          window.copied = value;
        },
      },
    });
    const characteristic = Object.assign(new EventTarget(), {
      async readValue() {
        return new DataView(new ArrayBuffer(1));
      },
      async startNotifications() {
        window.streaming = true;
        this.value = new DataView(new Uint8Array([0, 0, 0, 1, 2, 3, 4]).buffer);
        window.deliver = () => this.dispatchEvent(new Event("characteristicvaluechanged"));
        if (!window.holdAudio) window.deliver();
      },
    });
    const gatt = {
      async connect() {
        return this;
      },
      disconnect() {
        window.streaming = false;
      },
      async getPrimaryService() {
        return { getCharacteristic: () => characteristic };
      },
    };
    Object.defineProperty(navigator, "usb", {
      value: {
        requestDevice: async () => {
          throw new DOMException("", "NotFoundError");
        },
      },
    });
    Object.defineProperty(navigator, "bluetooth", {
      value: {
        requestDevice: async () => {
          if (window.failure) throw new DOMException("", window.failure);
          return Object.assign(new EventTarget(), { gatt });
        },
      },
    });
  });
  await page.goto("https://mimi.test/recorders");
  const group = page.getByRole("group", { name: "Desk" }),
    dialog = page.getByRole("dialog");
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const settings = async (scope) => {
    const panel = scope.locator(".recorder-settings");
    if (!(await panel.evaluate((d) => d.open))) await panel.locator(":scope > summary").click();
  };
  const advanced = async (scope) => {
    await settings(scope);
    await scope.locator(".recorder-settings details > summary").click();
  };
  const pane = page.locator("#recorder-pane"),
    form = pane.locator(".recorder-setup");
  const choices = page.locator(".recorder-choice"),
    methods = pane.locator("[data-method]");
  const select = async (provider) => {
    await page.locator("#choice-" + provider).click();
    if (await button(pane, "Add another").isVisible()) await button(pane, "Add another").click();
  };
  const pick = async (id) => {
    const option = pane.locator('[data-method="' + id + '"]');
    if (!(await option.isVisible())) await pane.getByText("Advanced options").click();
    await option.click();
  };
  await page.locator("#recorder-device").waitFor();
  await snap("saved");
  await page.locator("#choice-clip").click();
  await page
    .getByRole("group", { name: "Offline" })
    .getByText(/Needs attention/)
    .waitFor();
  assert.equal(await page.getByText("Connected", { exact: true }).count(), 0);
  assert.equal(await choices.count(), 7);
  await page.locator(".more-recorders").click();
  assert.equal(await choices.count(), 10);
  const visited = new Set();
  for (const choice of await choices.all()) {
    await select((await choice.getAttribute("id")).slice(7));
    if ((await choice.getAttribute("id")) === "choice-storage") continue;
    if ((await choice.getAttribute("id")) === "choice-doway") {
      await button(pane, "Import over Bluetooth").waitFor();
      assert.equal(await form.count(), 0);
      visited.add("doway-gatt");
      continue;
    }
    if ((await choice.getAttribute("id")) === "choice-comu" && !(await methods.count())) continue;
    await methods.first().waitFor();
    for (const method of await methods.all()) {
      const id = await method.getAttribute("data-method");
      await pick(id);
      if (id !== "omi-gatt") await form.getByLabel("Connection name").waitFor();
      await button(form, "Back").click();
      visited.add(id);
    }
  }
  assert(visited.has("doway-gatt"));
  assert.equal(visited.size, visited.has("comu-rest") ? 15 : 14);
  await page.locator("#choice-plaud").click();
  await button(pane, "Import audio file").click();
  await dialog.getByText("Upload & transcribe", { exact: true }).first().waitFor();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 375, height: 740 });
  await button(pane, "Recorders").click();
  await select("omi");
  await snap("methods-mobile");
  await pick("omi-gatt");
  await button(form, "Choose Omi and record").waitFor();
  assert(await form.evaluate((d) => d.scrollWidth <= d.clientWidth));
  await snap("setup-mobile");
  await button(form, "Back").click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await snap("methods");
  await pick("omi-gatt");
  const start = "Choose Omi and record";
  for (const failure of ["NotFoundError", "NetworkError"]) {
    await page.evaluate((value) => (window.failure = value), failure);
    await button(form, start).click();
    await button(form, start).waitFor();
    assert.equal(await form.getByRole("alert").count(), Number(failure === "NetworkError"));
  }
  await page.evaluate(() => {
    window.failure = null;
    window.holdAudio = true;
  });
  await button(form, start).click();
  await page.waitForFunction(() => window.streaming);
  assert(await form.getByText(/Waiting for the device/).isVisible());
  await button(form, "Cancel").click();
  await page.waitForFunction(() => !window.streaming);
  await button(form, start).click();
  await page.waitForFunction(() => window.streaming);
  await page.evaluate(() => window.deliver());
  await button(form, "Stop and review").waitFor();
  await snap("live");
  page.once("dialog", (d) => d.dismiss());
  await page.locator('a[href="/"]:visible').first().click();
  assert(await button(form, "Stop and review").isVisible());
  page.once("dialog", (d) => d.accept());
  await button(form, "Discard").click();
  await button(form, "Back").click();
  await button(pane, "Back").click();
  assert.equal(sources.length, 3);
  assert.equal(reservations.length, 0);
  await page.evaluate(() => (window.holdAudio = false));
  await button(group, start).click();
  await page.waitForFunction(() => window.streaming);
  failed = true;
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await page.getByText(/Couldn’t refresh connections/).waitFor();
  assert(await button(group, "Stop and review").isVisible());
  assert(await page.evaluate(() => window.streaming));
  failed = false;
  await button(page, "Retry").click();
  await page.getByText(/Couldn’t refresh connections/).waitFor({ state: "hidden" });
  assert(await page.evaluate(() => window.streaming));

  // Another tab moves the destination while capture is still running.
  Object.assign(device, {
    folderId: "shared",
    options: { ...device.options, folderId: "shared" },
    revision: 2,
  });
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await group.getByText(/Shared project/).waitFor();
  await button(group, "Stop and review").click();
  assert.equal(reservations.length, 0);
  await button(group, "Import recording").click();
  const retry = button(group, "Retry import to Shared project");
  await retry.waitFor();
  assert.deepEqual(
    reservations.map((r) => r.expectedFolderId),
    [null],
  );
  await retry.click();
  await group.getByText("Open meeting").waitFor();
  assert.deepEqual(
    reservations.map((r) => r.expectedFolderId),
    [null, "shared"],
  );
  assert.deepEqual(reservations[1].recording, reservations[0].recording);

  await settings(group);
  assert.equal(await button(group, "Test connection").count(), 0);
  await button(group, "Edit").click();
  await dialog.getByText("Omi webhooks", { exact: true }).click();
  await dialog.getByLabel("Vendor user ID").fill(uid);
  await button(dialog, "Save changes").click();
  await button(dialog, "Saving…").waitFor();
  for (const label of ["Close", "Cancel"]) assert(await button(dialog, label).isDisabled());
  await page.keyboard.press("Escape");
  await page.mouse.click(1, 1);
  assert(await dialog.isVisible());
  release.resolve();
  await dialog.getByText("one-time-proof").waitFor();
  const callback = url + "?uid=a%2Bb%26c";
  assert(await dialog.getByText(callback, { exact: true }).isVisible());
  await button(dialog, "Copy Webhook URL").click();
  assert.equal(await page.evaluate(() => window.copied), callback);
  await button(dialog, "Done").click();
  await advanced(group);
  await group.getByText(callback, { exact: true }).waitFor();

  await page.locator("#choice-onemira").click();
  const actions = page.getByRole("group", { name: "Bridge", exact: true });
  const picker = page.waitForEvent("filechooser");
  await actions.getByText("Import files").click();
  await (
    await picker
  ).setFiles({
    name: "test.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("---\nid: notes\ntitle: Test\n---\n## Transcript\nHello"),
  });
  await actions.getByText("Open meeting").waitFor();
  await advanced(actions);
  await button(actions, "Generate bridge token").click();
  await button(actions, "Rotate token").click();
  await dialog.getByText(/will stop working immediately/).waitFor();
  assert.deepEqual(issuance, [{ replace: false, revision: '"1"' }]);
  await button(dialog, "Rotate token").click();
  await dialog.getByText("replacement-proof").waitFor();
  assert.deepEqual(issuance, [
    { replace: false, revision: '"1"' },
    { replace: true, revision: '"2"' },
  ]);
  await button(dialog, "Done").click();

  await button(page.getByRole("group", { name: "Updated bridge" }), "Remove recorder").click();
  bridge.revision++;
  bridge.label = "Edited bridge";
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  const edited = page.getByRole("group", { name: "Edited bridge", includeHidden: true });
  await edited.waitFor();
  await button(dialog, "Remove recorder").click();
  await page.getByText(/Review the refreshed settings and confirm again/).waitFor();
  assert.deepEqual(disconnects, ['"3"']);
  await button(edited, "Remove recorder").click();
  await dialog.getByText(/Remove recorder · Edited bridge/).waitFor();
  await button(dialog, "Cancel").click();
  assert.equal(disconnects.length, 1);

  await button(edited, "Revoke token").click();
  await button(dialog, "Revoke token").click();
  await button(edited, "Generate bridge token").waitFor();
  assert.equal(bridge.hasBridgeToken, false);

  // Without APP_URL only one-time responses include the callback.
  await select("omi");
  await pick("omi-push");
  await form.getByLabel("Connection name").fill("Fallback");
  assert(await button(form, "Save settings").isDisabled());
  await form.getByLabel("Vendor user ID").fill(uid);
  await button(form, "Save settings").click();
  await dialog.getByText("initial-secret").waitFor();
  await button(dialog, "Done").click();
  await page.reload();
  const fallback = page.getByRole("group", { name: "Fallback" });
  await fallback.getByText(/Webhook URL unavailable/).waitFor();
  await advanced(fallback);
  await button(fallback, "Rotate secret").click();
  await button(dialog, "Rotate secret").click();
  await dialog.getByText("rotated-secret").waitFor();
  assert(await dialog.getByText(callback, { exact: true }).isVisible());
  assert.deepEqual(rotations, ['"1"']);
  await button(dialog, "Done").click();

  await select("omi");
  await pick("omi-gatt");
  await button(form, start).click();
  await button(form, "Stop and review").click();
  await button(form, "Import recording").waitFor();
  assert.equal(uploads.length, 0);
  assert(await choices.first().isDisabled());
  await form.getByLabel("Connection name").fill("Pendant");
  await form.getByRole("button", { name: /^Save to/ }).click();
  assert.equal(await page.getByRole("option", { name: "Other owner" }).count(), 0);
  await page.getByRole("option", { name: "Shared project" }).click();
  await snap("review");
  await button(form, "Import recording").click();
  await button(form, "Retry import").click();
  await form.waitFor({ state: "hidden" });
  await page.locator("#recorder-new-omi").waitFor();
  assert.equal(uploads.length, 2);
  assert.equal(sources.find((s) => s.id === "new-omi").options.folderId, "shared");
  assert.deepEqual(uploads[0], uploads[1]);
  assert.equal(sources.length, 5);
  sources.push({ ...device, id: "cloud", label: "Cloud", paths: ["omi-rest"], cloud: true, audio: true });
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  const cloud = page.locator("#recorder-cloud");
  await cloud.waitFor();
  await settings(cloud);
  await button(cloud, "Test connection").click();
  await page.getByText("Vendor connection verified.").waitFor();
  await cloud.getByLabel("Include audio").check();
  await button(cloud, "Sync recordings").click();
  await button(cloud, "Next page").click();
  await cloud.getByText(/No recordings found/).waitFor();
  assert.deepEqual(syncs, [{ audio: true }, { audio: true }]);
  await settings(cloud);
  await button(cloud, "Remove recorder").click();
  await button(dialog, "Remove recorder").click();
  await cloud.waitFor({ state: "detached" });

  // Plaud OAuth setup pane (primary Sign in with Plaud + collapsed manual fallback) & connected management view.
  await select("plaud");
  await pick("plaud-mcp");
  await button(form, "Sign in with Plaud").waitFor();
  await form.getByText("Before you sign in").waitFor();
  assert.equal(await form.getByLabel("API key or access token").isVisible(), false);
  await form.getByText("Advanced: Manual MCP Token").click();
  await form.getByLabel("API key or access token").waitFor();
  await button(form, "Back").click();

  const plaudOAuth = {
    managedBy: "user",
    provider: "plaud",
    id: "plaud-oauth",
    label: "Work Plaud",
    paths: ["plaud-mcp"],
    revision: 1,
    options: { audioHosts: [] },
    authMode: "oauth",
    accountId: "u-plaud",
    accountLabel: "rafa@plaud.test",
    autoSync: true,
    syncOptions: { initialLookbackDays: 30, preferOpenMimiTranscription: false },
    lastSyncAt: Date.now() - 60000,
    lastSyncSummary: { imported: 3, existing: 12, skipped: 0, failed: 0, at: Date.now() - 60000 },
    cloud: true,
    audio: true,
    status: "active",
    lastError: null,
  };
  sources.push(plaudOAuth);
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  const plaudCard = page.locator("#recorder-plaud-oauth");
  await plaudCard.waitFor();
  await plaudCard.getByText("Connected", { exact: true }).waitFor();
  await plaudCard.getByText(/rafa@plaud\.test/).waitFor();
  const result = plaudCard.locator(".plaud-result");
  await result.getByText("3 recordings imported").waitFor();
  await result.getByText("12 already imported").waitFor();
  await plaudCard.getByText("Every 15 minutes").waitFor();
  assert.equal(await pane.locator(".recorder-hero").count(), 0);
  await checkPlaudLibrary(page, plaudOAuth);
  await button(plaudCard, "Sync now").click();
  const syncing = button(plaudCard, "Syncing…");
  await syncing.waitFor();
  assert.equal(await syncing.isDisabled(), true);
  assert.doesNotMatch(await result.innerText(), /imported/);
  await result.getByText("Sync continues if you leave this page.").waitFor();

  const updatePlaud = async (patch) => {
    Object.assign(plaudOAuth, patch);
    await page.evaluate(() => dispatchEvent(new Event("focus")));
  };
  const opaque = "be913f2b7b1f47bbacd61024eda24c99";
  const empty = { imported: 0, existing: 0, skipped: 0, failed: 0, at: Date.now() };
  await updatePlaud({ status: "active", accountId: opaque, accountLabel: opaque, lastSyncSummary: empty });
  await result.getByText("No recordings found").waitFor();
  assert.doesNotMatch(await plaudCard.innerText(), /0 imported|0 already imported/);
  assert.equal((await plaudCard.innerText()).includes(opaque), false);
  await advanced(plaudCard);
  await plaudCard.getByText(opaque, { exact: true }).waitFor();
  await plaudCard.locator(".recorder-settings > summary").click();

  // The service can report a partial import with the connection still active.
  await updatePlaud({ lastSyncSummary: { ...empty, imported: 2, failed: 1, skipped: 1 } });
  await plaudCard.getByText("Partial sync").waitFor();
  assert.match(await result.innerText(), /2 imported · 1 skipped/);
  // A failed list request leaves the previous result intact.
  await updatePlaud({ status: "error", lastError: "rate_limited", updatedAt: empty.at + 1, autoSync: false });
  await result.getByText(/Too many requests/).waitFor();
  assert.doesNotMatch(await result.innerText(), /imported|failed to import|automatically/i);
  await plaudCard.getByText("Off", { exact: true }).waitFor();
  await updatePlaud({
    autoSync: true,
    status: "error",
    lastError: "unavailable",
    lastErrorDetail: "Plaud sync failed. Will retry automatically.",
    lastSyncSummary: { ...empty, failed: 1 },
    updatedAt: empty.at,
  });
  await plaudCard.getByText("Sync failed", { exact: true }).waitFor();
  await result.getByText("1 recording failed to import").waitFor();
  const retrySync = button(plaudCard, "Retry sync");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok((await retrySync.boundingBox()).height >= 44);
  const accepted = page.waitForResponse((r) => r.url().endsWith("/plaud-oauth/sync"));
  await retrySync.click();
  await syncing.waitFor();
  assert.equal(await syncing.isDisabled(), true);
  assert.doesNotMatch(await plaudCard.innerText(), /failed|retry automatically/i);
  assert.doesNotMatch(await result.innerText(), /leave this page/);
  const refreshed = page.waitForResponse((r) => r.url().endsWith("/api/recorders"));
  retryPlaud.resolve();
  await accepted;
  await refreshed;
  await result.getByText("Sync continues if you leave this page.").waitFor();
  await plaudCard.getByText("Previous sync", { exact: true }).waitFor();
  assert.equal(await plaudCard.getByText("Syncing…", { exact: true }).count(), 1);
  assert.doesNotMatch(await plaudCard.innerText(), /failed|retry automatically/i);
  await updatePlaud({ status: "needs_reconnect", lastError: "invalid_grant" });
  await plaudCard.getByText("Sign-in required", { exact: true }).waitFor();
  await button(plaudCard, "Reconnect Plaud").waitFor();
  assert.equal(await button(plaudCard, "Browse recordings").count(), 0);
  assert.equal(await retrySync.count(), 0);
  await page.setViewportSize({ width: 1280, height: 720 });
  Object.assign(plaudOAuth, {
    status: "active",
    lastError: null,
    lastErrorDetail: null,
    lastSyncSummary: empty,
  });
  await page.goto("https://mimi.test/recorders?plaud=reconnected&id=plaud-oauth");
  await button(plaudCard, "Sync now").waitFor();
  assert.equal(await page.locator(".recorder-wrap > .notice").count(), 0);
  assert.equal(new URL(page.url()).search, "");
  await settings(plaudCard);
  await button(plaudCard, "Disconnect").click();
  await button(dialog, "Disconnect").click();
  await plaudCard.waitFor({ state: "detached" });
  assert.deepEqual(plaudOAuthCalls, ["sync", "sync", "disconnect"]);
  await page.locator("#choice-omi").click();

  assert.deepEqual(errors, []);
  await button(group, start).click();
  await page.waitForFunction(() => window.streaming);
  session.signedIn = false;
  await page.evaluate(() => dispatchEvent(new Event("signed-out")));
  await page.waitForFunction(() => !window.streaming);
  assert.equal(await page.locator("#recorder-device").count(), 0);
  console.log("Recorder setup, Bluetooth capture and retry, sync, files, credentials and removal passed");
});
