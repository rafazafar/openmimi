// Run after npm run build with node test/recorders/browser.mjs.
// Playwright serves the app and synthetic API responses without a running Worker.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ locale: "en-US", permissions: ["microphone"] });
  page.setDefaultTimeout(5000);
  const device = { managedBy: "user", provider: "omi", id: "device", label: "Desk", paths: ["omi-gatt"],
    revision: 1, options: { audioHosts: [] }, status: "untested" };
  const legacy = { managedBy: "env", provider: "clip", id: "offline", label: "Offline", paths: [] };
  const bridge = { ...device, id: "bridge", label: "Bridge", provider: "onemira", paths: ["onemira-okf"], bridgeEligible: true, hasBridgeToken: false };
  const issuance = [], reservations = [], rotations = [], disconnects = [];
  const sources = [device, legacy, bridge];
  const session = { signedIn: true, missing: [], calendars: [], workspace: { name: "Test" }, me: { id: "everyone", settings: {} } };
  const url = "https://mimi.test/api/hooks/recorders/omi/wh_test", uid = "a+b&c";
  const release = Promise.withResolvers();
  let failed = false;
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/recorders") return route.fulfill({ path: "dist/index.html" });
    if (path.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + path });
    if (path === "/api/session") return route.fulfill({ json: session });
    if (path === "/api/folders") return route.fulfill({ json: [{ id: "shared", name: "Shared project", parentId: null, ownerId: null, level: 2 }] });
    if (path === "/api/recorders") return failed ? route.fulfill({ status: 503 }) : route.fulfill({ json: { adapters: [], sources } });
    const revision = route.request().headers()["if-match"];
    if (path === "/api/recorders/device/import") {
      const body = route.request().postDataJSON();
      reservations.push(body);
      if (body.expectedFolderId !== device.folderId) return route.fulfill({ status: 409, json: { code: "configuration_changed" } });
      return route.fulfill({ status: 201, json: { id: "meeting", claim: "claim", partSize: 1024 } });
    }
    if (path === "/api/recorders/device/uploads/meeting/parts/1") {
      assert.equal(route.request().postDataBuffer().toString("ascii", 0, 4), "RIFF");
      return route.fulfill({ json: { partNumber: 1, etag: "test" } });
    }
    if (path === "/api/recorders/device/uploads/meeting/finish") return route.fulfill({ json: { id: "meeting", status: "created" } });
    if (path === "/api/recorders/connections") {
      const input = route.request().postDataJSON();
      const connection = { ...device, ...input, id: "push", revision: 1, hasWebhookSecret: true, webhookUrl: null };
      sources.push(connection);
      return route.fulfill({ status: 201, json: { connection, webhookUrl: url, webhookSecret: "initial-secret" } });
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
      Object.assign(device, { options: { ...device.options, uid }, paths: ["omi-gatt", "omi-push"], hasWebhookSecret: true, webhookUrl: url });
      return route.fulfill({ json: { connection: device, webhookUrl: url, webhookSecret: "one-time-proof" } });
    }
    return route.fulfill({ json: [] });
  });
  await page.addInitScript(() => {
    const characteristic = Object.assign(new EventTarget(), {
      async readValue() { return new DataView(new ArrayBuffer(1)); },
      async startNotifications() {
        window.streaming = true;
        this.value = new DataView(new Uint8Array([0, 0, 0, 1, 2, 3, 4]).buffer);
        this.dispatchEvent(new Event("characteristicvaluechanged"));
      },
    });
    const gatt = { async connect() { return this; }, disconnect() { window.streaming = false; },
      async getPrimaryService() { return { getCharacteristic: () => characteristic }; } };
    Object.defineProperty(navigator, "bluetooth", { value: { requestDevice: async () => Object.assign(new EventTarget(), { gatt }) } });
  });
  await page.goto("https://mimi.test/recorders");
  const group = page.getByRole("group", { name: "Desk" }), dialog = page.getByRole("dialog");
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  await page.locator('[aria-labelledby="family-clip"] .recorder-badge', { hasText: "Needs attention" }).waitFor();
  await button(group, "Connect").click();
  await page.waitForFunction(() => window.streaming);
  failed = true;
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await page.getByText(/Couldn’t refresh connections/).waitFor();
  assert(await button(group, "Stop and import").isVisible());
  assert(await page.evaluate(() => window.streaming));
  failed = false;
  await button(page, "Retry").click();
  await page.getByText(/Couldn’t refresh connections/).waitFor({ state: "hidden" });
  assert(await page.evaluate(() => window.streaming));

  // Another tab moves the destination while capture is still running.
  Object.assign(device, { folderId: "shared", options: { ...device.options, folderId: "shared" }, revision: 2 });
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await group.getByText(/Shared project/).waitFor();
  await button(group, "Stop and import").click();
  const retry = button(group, "Retry import to Shared project");
  await retry.waitFor();
  assert.deepEqual(reservations.map((r) => r.expectedFolderId), [null]);
  await retry.click();
  await group.getByText("Open meeting").waitFor();
  assert.deepEqual(reservations.map((r) => r.expectedFolderId), [null, "shared"]);
  assert.deepEqual(reservations[1].recording, reservations[0].recording);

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
  await button(dialog, "Done").click();
  await group.locator("summary").click();
  await group.getByText(callback, { exact: true }).waitFor();

  const actions = page.getByRole("group", { name: "Bridge", exact: true });
  await actions.locator("summary").click();
  await button(actions, "Generate bridge token").click();
  await button(actions, "Rotate token").click();
  await dialog.getByText(/will stop working immediately/).waitFor();
  assert.deepEqual(issuance, [{ replace: false, revision: '"1"' }]);
  await button(dialog, "Rotate token").click();
  await dialog.getByText("replacement-proof").waitFor();
  assert.deepEqual(issuance, [{ replace: false, revision: '"1"' }, { replace: true, revision: '"2"' }]);
  await button(dialog, "Done").click();

  await button(page.getByRole("group", { name: "Updated bridge" }), "Disconnect").click();
  bridge.revision++;
  bridge.label = "Edited bridge";
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  const edited = page.getByRole("group", { name: "Edited bridge", includeHidden: true });
  await edited.waitFor();
  await button(dialog, "Disconnect").click();
  await page.getByText(/Review the refreshed settings and confirm again/).waitFor();
  assert.deepEqual(disconnects, ['"3"']);
  await button(edited, "Disconnect").click();
  await dialog.getByText(/Disconnect · Edited bridge/).waitFor();
  await button(dialog, "Cancel").click();
  assert.equal(disconnects.length, 1);

  // Without APP_URL only one-time responses include the callback.
  await button(page, "Add another · Omi").click();
  await dialog.getByLabel("Connection name").fill("Fallback");
  await dialog.getByText("Omi webhooks", { exact: true }).click();
  await dialog.getByLabel("Vendor user ID").fill(uid);
  await dialog.locator('input[type="password"]').fill("test-key");
  await button(dialog, "Connect").click();
  await dialog.getByText("initial-secret").waitFor();
  await button(dialog, "Done").click();
  await page.reload();
  const fallback = page.getByRole("group", { name: "Fallback" });
  await fallback.getByText(/Webhook URL unavailable/).waitFor();
  await fallback.locator("summary").click();
  await button(fallback, "Rotate secret").click();
  await button(dialog, "Rotate secret").click();
  await dialog.getByText("rotated-secret").waitFor();
  assert(await dialog.getByText(callback, { exact: true }).isVisible());
  assert.deepEqual(rotations, ['"1"']);
  await button(dialog, "Done").click();

  await button(group, "Connect").click();
  await page.waitForFunction(() => window.streaming);
  session.signedIn = false;
  await page.evaluate(() => dispatchEvent(new Event("signed-out")));
  await page.waitForFunction(() => !window.streaming);
  assert.equal(await page.locator("#recorder-device").count(), 0);
  console.log("Recorder catalog, Bluetooth lifetime and retry, save dialog, confirmations and webhook rotation passed");
} finally {
  await browser.close();
}
