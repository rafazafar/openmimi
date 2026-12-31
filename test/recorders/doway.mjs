import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { session, user } from "../factories/user.mjs";
import { checkSelectionTarget, recorderPage, withBrowser } from "../helpers/browser.mjs";

// Only the browser's BLE boundary is simulated. Use the production picker, protocol,
// integrity checks, upload client and UI, with no radio or network access.
function bluetooth() {
  const test = (window.card = {
    mode: "oem",
    choices: [],
    writes: [],
    removed: [],
    reads: [],
    offsets: [],
    closes: 0,
    opens: 0,
    offlineAttempts: 0,
    lookups: 0,
    connectedIds: [],
  });
  const id = (n) => "0000b0b" + n + "-0000-1000-8000-00805f9b34fb";
  const ascii = (text) => new TextEncoder().encode(text);
  const asU32 = (n) => [n >>> 24, n >>> 16, n >>> 8, n & 255];
  function sample(frames) {
    const bytes = new Uint8Array(144 * frames + 40);
    for (let i = 0; i < bytes.length; i += 144) bytes.set([255, 243, 72, 196], i);
    return bytes;
  }
  let audio = sample(80);
  const library = [
    ["20261230185252", 20603],
    ["20261230183407", 741],
    ["20261229151539", 4245],
    ["20261229091628", 424],
    ["20261228163222", 50809],
    ["20261227105249", 10454],
  ];
  function packet(op, body) {
    const buf = new Uint8Array([160, 10, 1, op, body.length, ...body]);
    let sum = 0;
    for (let b of buf) {
      for (let i = 0; i < 8; i++) {
        const low = (sum ^ b) & 1;
        b >>= 1;
        sum = (sum >>> 1) ^ (low ? 0xa001 : 0);
      }
    }
    return new Uint8Array([...buf, sum, sum >> 8]);
  }
  function characteristic(n) {
    return Object.assign(new EventTarget(), {
      uuid: id(n),
      properties: { notify: n !== 1, writeWithoutResponse: n === 1 },
      async startNotifications() {
        if (n === 3) this.emit(audio.slice(30));
      },
      async stopNotifications() {},
      emit(bytes) {
        this.value = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        this.dispatchEvent(new Event("characteristicvaluechanged"));
      },
    });
  }
  function select(idOverride) {
    if (test.mode === "hour") audio = sample(100000);
    const cmd = characteristic(1),
      reply = characteristic(2),
      live = characteristic(3),
      file = characteristic(4);
    const all = test.mode === "unsupported" ? [cmd, reply] : [cmd, reply, live, file];
    const service = {
      async getCharacteristics() {
        return all;
      },
      async getCharacteristic(uuid) {
        return all.find((c) => c.uuid === uuid);
      },
    };
    const device = new EventTarget();
    device.id = idOverride ?? (test.mode === "different" ? "another-recorder" : "this-recorder");
    device.name = test.mode === "oem" || test.mode === "otherLive" ? "Brand B" : "X Note";
    let stale = false,
      staged;
    device.gatt = {
      connected: false,
      async connect() {
        if (test.mode === "revoked") throw new DOMException("Revoked", "SecurityError");
        if (test.mode === "offline") stale = true;
        if (stale) {
          test.offlineAttempts++;
          throw new DOMException("Device unavailable", "NetworkError");
        }
        this.connected = true;
        test.connectedIds.push(device.id);
        test.opens++;
        return this;
      },
      async getPrimaryService(uuid) {
        if (uuid !== id(0)) throw Error("unexpected service");
        return service;
      },
      disconnect() {
        staged = undefined;
        this.connected = false;
        test.closes++;
      },
    };
    cmd.writeValueWithoutResponse = async (bytes) => {
      const code = bytes[3];
      test.writes.push(code);
      const send = (data) => reply.emit(packet(code, data));
      switch (code) {
        case 1:
          return send(ascii("private-id"));
        case 2:
          return send([...ascii("228344"), ...new Uint8Array(10)]);
        case 3:
          return send([0]);
        case 5: {
          const status = new Uint8Array(52);
          status.set([0, 0, 234, 60, 0, 0, 234, 56]);
          status[9] = 62;
          status[10] = ["live", "otherLive"].includes(test.mode) ? 1 : 0;
          return send(status);
        }
        case 10:
          if (test.mode === "empty") return send([2]);
          if (test.mode === "many") {
            for (let n = 0; n < 56; n++)
              send([1, ...ascii("202611081026" + String(n).padStart(2, "0")), ...asU32(audio.length), 0]);
            return send([2]);
          }
          if (["library", "pair", "lostDelete"].includes(test.mode)) {
            for (const [date, frames] of library.slice(0, test.mode === "pair" ? 2 : undefined))
              if (!test.removed.includes(date)) send([1, ...ascii(date), ...asU32(frames * 144 + 40), 0]);
            return send([2]);
          }
          for (const [date, size] of [
            ["20260607120301", 0],
            ["20260607120501", 256 * 1024 ** 2 + 1],
            ["20260607120401", audio.length],
          ])
            send([1, ...ascii(date), ...asU32(size), 0]);
          return send([2]);
        case 11: {
          const name = new TextDecoder().decode(bytes.slice(5, 19));
          test.reads.push(name);
          const frames = library.find(([date]) => date === name)?.[1];
          if (frames) audio = sample(frames);
          const offset = new DataView(bytes.buffer, bytes.byteOffset).getUint32(19);
          send([0, ...asU32(audio.length)]);
          if (test.mode === "pause") return file.emit(audio.slice(0, 244));
          if (test.mode === "corrupt") return file.emit(new Uint8Array(audio.length + 1));
          if (test.mode === "hour") test.offsets.push(offset);
          for (let i = offset; i < audio.length; i += 244) {
            if (test.mode === "hour" && test.offsets.length === 1 && i === 244 * 256 * 136) {
              device.gatt.connected = false;
              device.dispatchEvent(new Event("gattserverdisconnected"));
              return;
            }
            file.emit(audio.subarray(i, i + 244));
            // Let the BLE stream drain before the next burst.
            if (((i - offset) / 244) % 256 === 255) await new Promise((resolve) => setTimeout(resolve, 0));
          }
          return send([2]);
        }
        case 13: {
          const date = new TextDecoder().decode(bytes.slice(5, -2));
          if (date !== test.reads.at(-1) || test.removed.includes(date)) throw Error("Wrong recording");
          if (!staged) {
            staged = date;
            return send([0]);
          }
          if (staged !== date) throw Error("Changed delete request");
          staged = undefined;
          test.removed.push(date);
          if (test.mode === "lostDelete") throw new DOMException("lost acknowledgement", "NetworkError");
          return send([1]);
        }
        default:
          throw Error("unexpected device command");
      }
    };
    return device;
  }
  Object.defineProperty(navigator, "bluetooth", {
    configurable: true,
    value: {
      async requestDevice(options) {
        test.choices.push(options);
        if (test.mode === "cancel") throw new DOMException("dismissed", "NotFoundError");
        return select();
      },
    },
  });
  // A browser without getDevices still supports reconnects in the same document.
  const grants = new URL(location.href).searchParams.get("grants");
  if (grants === "blocked") {
    for (const op of ["getItem", "setItem", "removeItem"]) {
      const actual = Storage.prototype[op];
      Storage.prototype[op] = function (key, ...args) {
        if (key.startsWith("openmimi.doway.")) throw new DOMException("Blocked", "SecurityError");
        return actual.call(this, key, ...args);
      };
    }
  }
  if (grants) {
    navigator.bluetooth.getDevices = async () => {
      test.lookups++;
      if (grants === "denied") throw new DOMException("Denied", "SecurityError");
      if (grants === "none") return [select("another-recorder")];
      if (grants === "slow")
        await new Promise((resolve) => {
          window.releaseLookup = resolve;
        });
      // Both devices advertise the same name. The last recorder is second.
      return [select("another-recorder"), select("this-recorder")];
    };
  }
}

await withBrowser(async (browser) => {
  const context = await browser.newContext({ locale: "en-US", permissions: ["microphone"] });
  const { page, errors } = await recorderPage(context, 5000);
  const sources = [],
    payloads = [],
    uploads = [],
    destinations = [];
  const folders = [
    { id: "release", name: "Product launch" },
    { id: "design", name: "Design review" },
    { id: "long", name: "Research and interviews with development partners" },
    { id: "readonly", name: "View only" },
  ].map((f) => ({ ...f, level: f.id === "readonly" ? 1 : 2, ownerId: "another-user", parentId: null }));
  const history = [
    { filename: "20261229151539.mp3", size: 4245 * 144 + 40, id: "prior", folderId: "design" },
    { filename: "20261228163222.mp3", size: 50809 * 144 + 40, id: "older", folderId: "release" },
  ];
  const verifications = [];
  let allowCleanup = false,
    waitForCheck;
  let account = "everyone",
    historyFailed = false,
    restores = 0,
    delayRestore,
    failAt,
    matchProject,
    delayUpload;
  const snapshot = async (name) => {
    if (process.env.SHOTS) {
      await page.evaluate(() =>
        Promise.all(Array.from(document.images, (img) => img.decode().catch(() => {}))),
      );
      await page.screenshot({
        path: process.env.SHOTS + "/doway-" + name + ".png",
        animations: "disabled",
        fullPage: true,
      });
    }
  };
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    if (path === "/recorders") return route.fulfill({ path: "dist/index.html" });
    if (path.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + path });
    if (path === "/api/session") return route.fulfill({ json: session({ me: user({ id: account }) }) });
    if (path === "/api/usage") return route.fulfill({ json: { meetings: 1, seconds: 20, bytes: 80 } });
    if (path === "/api/calendar") return route.fulfill({ json: { accounts: [], events: [] } });
    if (path === "/api/folders") return route.fulfill({ json: folders });
    if (path === "/api/recorders") return route.fulfill({ json: { adapters: [], sources } });
    if (path === "/api/trash/prior/restore") {
      assert.equal(req.method(), "POST");
      restores++;
      await delayRestore;
      delete history.find((item) => item.id === "prior").inTrash;
      return route.fulfill({ status: 204 });
    }
    if (path === "/api/recorders/doway/imports") {
      assert.equal(req.method(), "GET");
      assert.equal(req.postData(), null);
      assert.equal(url.search, "");
      return historyFailed
        ? route.fulfill({ status: 503, json: {} })
        : route.fulfill({ json: { items: history } });
    }
    if (path.startsWith("/api/recorders/doway/imports/") && path.endsWith("/verify")) {
      assert.equal(req.method(), "POST");
      const id = path.split("/").at(-2);
      const { filename, size, sha256 } = req.postDataJSON();
      assert.match(sha256, /^[0-9a-f]{64}$/);
      assert(history.some((h) => !h.inTrash && h.id === id && h.filename === filename && h.size === size));
      verifications.push({ id, filename, sha256 });
      if (waitForCheck) await waitForCheck;
      return route.fulfill({ json: { id, verified: allowCleanup } });
    }
    if (path === "/api/recorders/connections") {
      const data = req.postDataJSON();
      const connection = { ...data, revision: 1, managedBy: "user", id: "card", status: "untested" };
      sources.push(connection);
      return route.fulfill({ status: 201, json: { connection } });
    }
    if (path === "/api/recorders/card/import") {
      payloads.push(req.postDataJSON());
      matchProject = url.searchParams.get("project");
      assert.equal(matchProject, payloads.at(-1).expectedFolderId ?? "");
      if (payloads.length === 1)
        return route.fulfill({ status: 409, json: { code: "configuration_changed" } });
      if (payloads.length === failAt)
        return route.fulfill({ status: 409, json: { error: "Mismatched upload." } });
      return route.fulfill({
        status: 201,
        json: { status: "pending", id: "meeting" + payloads.length, claim: "local", partSize: 8 * 1024 ** 2 },
      });
    }
    if (path.startsWith("/api/recorders/card/uploads/")) {
      assert.equal(matchProject, url.searchParams.get("project"));
      if (path.includes("/parts/")) {
        uploads.push(req.postDataBuffer());
        if (delayUpload) await delayUpload;
        return route.fulfill({ json: { partNumber: Number(path.split("/").at(-1)), etag: "part" } });
      }
      const id = path.split("/").at(-2);
      const { filename, size } = req.postDataJSON().recording.audio;
      destinations.push(matchProject);
      if (/^20\d{12}\.mp3$/.test(filename))
        history.push({ filename, size, id, folderId: matchProject || null });
      return route.fulfill({ status: 202, json: { status: "created", id } });
    }
    return route.fulfill({ json: [] });
  });
  const mode = (value) =>
    page.evaluate((mode) => {
      window.card.mode = mode;
    }, value);
  const state = () => page.evaluate(() => window.card);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const phase = (p) => page.locator('.doway[data-phase="' + p + '"]').waitFor();
  const choose = async (name, action = "Import over Bluetooth") => {
    await mode(name);
    await button(action).click();
  };
  const back = async () => {
    await button("Back to recorders").click();
    await phase("idle");
  };
  const file = (time) => page.getByRole("checkbox", { name: new RegExp(time) });
  const project = (time) => page.getByRole("button", { name: new RegExp("Project for .*" + time) });
  const master = page.getByRole("checkbox", { name: /select all/i });
  const bulk = page.getByRole("button", { name: /^Assign project to selected recordings/ });
  const assign = async (trigger, name) => {
    await trigger.click();
    const menu = page.locator(".destination-panel");
    await menu.waitFor();
    assert.equal(await menu.getByRole("option", { name: "View only" }).count(), 0);
    assert.equal(await menu.getByRole("option").count(), 4);
    await menu.getByRole("option", { name, exact: true }).click();
    await menu.waitFor({ state: "detached" });
  };
  const setup = async (grants = "") => {
    await page.goto("https://mimi.test/recorders" + (grants ? "?grants=" + grants : ""));
    await page.locator("#choice-plaud + #choice-doway + #choice-comu").waitFor();
    assert.equal(await page.locator("#choice-doway b").innerText(), "Doway");
    await page.locator("#choice-doway").click();
    await phase("idle");
  };
  const fit = async () => {
    assert(await page.locator(".doway").evaluate((el) => el.scrollWidth <= el.clientWidth));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.mouse.move(0, 0);
    await page.waitForFunction(() => {
      const buttons = [...document.querySelectorAll(".library-tabs button")];
      return (
        buttons.length === 3 &&
        buttons.every((button) => {
          const { x, y, width, height } = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(x + width / 2, y + height * 0.75));
        })
      );
    });
    for (const selector of [".library-state", ".library-date span"])
      assert(
        await page
          .locator(selector)
          .evaluateAll((cells) =>
            cells.every((el) => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1),
          ),
        selector + " should fit on one line",
      );
  };
  await page.addInitScript(bluetooth);
  await setup();
  assert.equal(await page.locator(".doway input,.recorder-setup").count(), 0);
  await snapshot("start");
  await choose("cancel");
  await phase("idle");
  const [pick] = (await state()).choices;
  assert(pick.filters.some((f) => f.namePrefix === "X Note"));
  assert(pick.filters.some((f) => f.services?.[0] === pick.optionalServices[0]));
  await choose("unsupported");
  await page.getByText(/can’t import over Bluetooth/).waitFor();
  assert.deepEqual((await state()).writes, []);
  await choose("oem", "Try all Bluetooth devices");
  await phase("select");
  assert((await state()).choices.at(-1).acceptAllDevices);
  assert.doesNotMatch(
    await page.locator(".doway").innerText(),
    /private-id|Brand B|228344|protocol|experimental/i,
  );
  assert.equal(await page.getByRole("switch").count(), 0);
  assert(await file("12:03:01").isDisabled());
  assert(await file("12:05:01").isDisabled());
  assert(await file("12:04:01").isChecked());
  const previous = (await state()).choices.length;
  await button("Refresh recordings").click();
  await phase("select");
  assert.equal((await state()).choices.length, previous);
  assert.equal(sources.length, 0);
  await mode("pause");
  await button("Import recording").click();
  await phase("downloading");
  await page.waitForFunction(() => window.card.writes.includes(11));
  await button("Cancel").click();
  await phase("select");
  assert.equal(payloads.length, 0);
  await mode("corrupt");
  await button("Import recording").click();
  await page.getByText(/recording is incomplete/).waitFor();
  assert.equal(sources.length, 0);
  await mode("oem");
  await button("Retry import").click();
  await phase("retry");
  await page.getByRole("alert").getByText("Check the project and try again.").waitFor();
  const opens = (await state()).opens;
  assert.equal(sources.length, 1);
  assert.deepEqual(sources[0].paths, ["doway-gatt"]);
  assert(sources[0].options.experimental && sources[0].options.unofficial);
  await button("Retry import").click();
  await page.locator('a[href="/m/meeting2"]').waitFor();
  assert.equal((await state()).opens, opens);
  assert.equal(payloads[1].attempt, payloads[0].attempt);
  assert.equal(payloads[0].expectedFolderId, null);
  assert.equal(payloads[1].recording.provider, "doway");
  assert.equal(payloads[1].recording.audio.contentType, "audio/mpeg");
  assert.equal(payloads[1].recording.audio.size, 144 * 80 + 40);
  assert.equal(payloads[1].recording.externalId, createHash("sha256").update(uploads[0]).digest("hex"));
  assert.doesNotMatch(JSON.stringify(payloads), /private-id|Brand B/);
  await back();
  const beforeHome = (await state()).opens;
  await page.getByRole("link", { name: "Home", exact: true }).click();
  const shortcut = page.locator('.record-controls a[href="/recorders?device=doway"]');
  await shortcut.waitFor();
  assert.equal((await shortcut.innerText()).trim(), "Doway");
  assert.equal((await state()).opens, beforeHome);
  await shortcut.click();
  await button("Reconnect last recorder").waitFor();
  assert.equal((await state()).opens, beforeHome);
  await snapshot("remembered");
  await choose("oem", "Reconnect last recorder");
  await page.locator('a[href="/m/meeting2"]').waitFor();
  assert.equal((await state()).choices.length, previous);
  assert.equal(await master.count(), 0);
  await back();
  await choose("otherLive", "Choose another recorder");
  await page.getByText(/Recording in progress/).waitFor();
  assert.equal(await button("Capture live audio").count(), 0);
  await back();
  await choose("live", "Choose another recorder");
  await button("Capture live audio").click();
  await button("End copy and review").click();
  await phase("review");
  assert.equal(uploads.length, 1);
  await button("Import recording").click();
  await page.getByText("Open meeting").waitFor();
  assert.equal(uploads[1].length, 144 * 79);
  // Interrupt an hour of audio after 8 MiB. Resume on the same device and upload in two parts.
  await choose("hour", "Choose another recorder");
  await file("12:04:01").waitFor();
  const choices = (await state()).choices.length;
  await button("Import recording").click();
  await page.locator('a[href="/m/meeting4"]').waitFor({ timeout: 15000 });
  const recording = payloads.at(-1).recording;
  assert.equal(recording.duration, 3600);
  assert.equal(recording.audio.size, 14400040);
  assert.equal(uploads.length, 4);
  assert.equal(uploads[2].length, 8 * 1024 ** 2);
  assert.equal(
    recording.externalId,
    createHash("sha256").update(uploads[2]).update(uploads[3]).digest("hex"),
  );
  const card = await state();
  assert.equal(card.choices.length, choices);
  assert.deepEqual(card.offsets, [0, 244 * 256 * 136 - 4096]);
  assert(card.writes.every((b) => [1, 2, 3, 5, 10, 11].includes(b)));
  assert.equal(card.closes, card.opens);
  await back();
  await choose("pair", "Choose another recorder");
  await phase("select");
  assert(await button("Import recording").isDisabled());
  await master.check();
  await assign(project("18:52:52"), "Product launch");
  assert.equal(await page.locator(".doway .destination-trigger").count(), 3);
  await snapshot("pair");
  await back();
  historyFailed = true;
  await choose("library", "Choose another recorder");
  await page.getByText(/Couldn’t check past imports/).waitFor();
  assert.equal(await master.count(), 0);
  assert.equal(await button("Import recording").count(), 0);
  historyFailed = false;
  await button("Refresh recordings").click();
  await master.waitFor();
  assert.equal(await page.locator(".library-row").count(), 6);
  assert.equal(await page.locator(".library-row[data-imported=true]").count(), 2);
  assert.equal(await page.locator('a[href="/m/prior"]').count(), 1);
  await checkSelectionTarget(master);
  await checkSelectionTarget(file("18:52:52"));
  await master.check();
  assert.equal(await page.locator(".library-row input:checked").count(), 4);
  await assign(bulk, "Design review");
  await master.uncheck();
  assert.equal(await page.locator(".library-row input:checked").count(), 0);
  await page.locator(".library-row").first().locator(".library-name").click();
  assert(await file("18:52:52").isChecked());
  assert(await master.evaluate((el) => el.indeterminate));
  await file("18:34:07").check();
  await assign(project("18:52:52"), "Product launch");
  await assign(project("09:16:28"), "Unassigned");
  await assign(project("10:52:49"), "Research and interviews with development partners");
  await page.locator(".library-tabs button").last().click();
  assert.equal(await page.locator(".library-row").count(), 2);
  assert.equal(await master.count(), 1);
  assert(await button("Free up space").isDisabled());
  await master.check();
  assert.equal(await page.locator(".library-row input:checked").count(), 2);
  await master.uncheck();
  await checkSelectionTarget(file("15:15:39"));
  await file("15:15:39").check();
  await snapshot("cleanup");
  await button("Free up space").click();
  await page.getByRole("dialog").waitFor();
  await snapshot("confirm");
  await button("Cancel").click();
  assert.equal(verifications.length, 0);
  assert.equal((await state()).writes.includes(13), false);
  await page.locator(".library-tabs button").nth(1).click();
  assert.equal(await page.locator(".library-row").count(), 4);
  await page.locator(".library-tabs button").first().click();
  await button("Refresh recordings").click();
  await phase("select");
  assert.equal(await project("18:52:52").innerText(), "Product launch");
  assert.equal(await project("18:34:07").innerText(), "Design review");
  assert.equal(await page.locator(".library-row input:checked").count(), 2);
  await fit();
  await snapshot("list");
  await page.setViewportSize({ width: 375, height: 810 });
  await fit();
  await snapshot("phone");
  await checkSelectionTarget(master);
  await checkSelectionTarget(file("18:34:07"));
  await file("18:34:07").click({ position: { x: 3, y: 3 } });
  assert.equal(await file("18:34:07").isChecked(), false);
  await file("18:34:07").click({ position: { x: 41, y: 41 } });
  assert(await file("18:34:07").isChecked());
  const beforeLoss = await state();
  await mode("offline");
  await button("Import 2 recordings").click();
  const reconnect = "Reconnect & import";
  await button(reconnect).waitFor({ timeout: 12000 });
  assert.equal((await state()).offlineAttempts, 4);
  assert.equal((await state()).choices.length, beforeLoss.choices.length);
  await fit();
  await snapshot("disconnected");
  await choose("cancel", reconnect);
  await button(reconnect).waitFor();
  await choose("different", reconnect);
  await page.getByText("Choose the same recorder to continue.").waitFor();
  assert.equal((await state()).opens, beforeLoss.opens);
  assert.deepEqual((await state()).reads, beforeLoss.reads);
  assert.equal(await page.locator(".library-row input:checked").count(), 2);
  assert.equal(await project("18:52:52").innerText(), "Product launch");
  assert.equal(await project("18:34:07").innerText(), "Design review");
  await page.setViewportSize({ width: 1280, height: 760 });
  failAt = payloads.length + 2;
  await choose("library", reconnect);
  await phase("retry");
  assert.equal((await state()).choices.length, beforeLoss.choices.length + 3);
  assert((await state()).choices.at(-1).filters.some((f) => f.name === "X Note"));
  await page
    .getByRole("alert")
    .getByText("Bluetooth transfer complete. Retry to save this recording.")
    .waitFor();
  const after = (await state()).reads;
  assert.deepEqual(after.slice(-2), ["20261230185252", "20261230183407"]);
  assert.equal(await page.locator(".library-row[data-imported=true]").count(), 3);
  await button("Retry import").click();
  await page.locator('a[href="/m/meeting7"]').waitFor();
  assert.equal((await state()).choices.length, beforeLoss.choices.length + 3);
  assert.deepEqual((await state()).reads, after);
  assert.equal(payloads[5].attempt, payloads[6].attempt);
  assert.deepEqual(destinations.slice(-2), ["release", "design"]);
  assert.equal(sources.length, 1);
  await snapshot("done");
  const beforeRestore = payloads.length;
  history.find((item) => item.id === "prior").inTrash = true;
  await button("Refresh recordings").click();
  await page.getByText("In Trash").waitFor();
  assert.equal(await page.locator('a[href="/m/prior"]').count(), 0);
  assert.equal(await file("15:15:39").count(), 0);
  await page.setViewportSize({ width: 320, height: 690 });
  await snapshot("trash");
  await fit();
  let finishRestore;
  delayRestore = new Promise((resolve) => {
    finishRestore = resolve;
  });
  const restore = page.getByRole("button", { name: /Restore · .*15:15:39/ });
  await restore.click();
  assert(await restore.isDisabled());
  assert(await button("Refresh recordings").isDisabled());
  finishRestore();
  await page.locator('a[href="/m/prior"]').waitFor();
  await page.getByText("Restored.", { exact: true }).waitFor();
  await button("Dismiss").click();
  assert.equal(restores, 1);
  assert.deepEqual((await state()).reads, after);
  assert.equal(payloads.length, beforeRestore);
  await page.setViewportSize({ width: 1280, height: 760 });
  let resolve;
  delayUpload = new Promise((r) => {
    resolve = r;
  });
  await master.check();
  await button("Import 2 recordings").click();
  await phase("saving");
  await button("Stop after this file").click();
  resolve();
  await phase("select");
  assert.equal((await state()).reads.length, after.length + 1);
  assert.equal(await page.locator(".library-row[data-imported=true]").count(), 5);
  assert(await file("10:52:49").isChecked());
  await back();
  await choose("many", "Choose another recorder");
  await phase("select");
  assert.equal(await page.locator(".library-row").count(), 50);
  await master.focus();
  await page.keyboard.press("Space");
  await button("Import 56 recordings").waitFor();
  await assign(bulk, "Product launch");
  await button("Show more").click();
  assert.equal(await page.locator(".library-row").count(), 56);
  assert(await file("10:26:00").isChecked());
  assert.equal(await project("10:26:00").innerText(), "Product launch");
  await page.locator(".recorders").evaluate((el) => el.scrollTo(0, el.scrollHeight / 2));
  await snapshot("many");
  for (const control of [master, button("Import 56 recordings")])
    assert(
      await control.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }),
    );
  await master.uncheck();
  assert.equal(await page.locator(".library-row input:checked").count(), 0);
  await back();
  await choose("empty", "Choose another recorder");
  await page.getByText("No recordings found.").waitFor();

  // A new document must use a saved choice and a matching browser grant.
  // Do not guess from the name or connect just because the pane is visible.
  const importedBefore = payloads.length;
  const reconnectLast = button("Reconnect last recorder");
  const pickRecorder = button("Import over Bluetooth");
  const stored = () => page.evaluate(() => JSON.stringify(localStorage));
  await setup("both");
  await pickRecorder.waitFor();
  assert.equal((await state()).lookups, 0);
  await choose("library");
  await phase("select");
  const saved = await stored();
  assert.doesNotMatch(saved, /private-id|this-recorder|X Note/);
  await page.reload();
  await page.locator("#choice-doway").click();
  await reconnectLast.waitFor();
  assert.equal((await state()).lookups, 1);
  assert.equal((await state()).opens, 0);
  await choose("library", "Reconnect last recorder");
  await phase("select");
  assert.deepEqual((await state()).connectedIds, ["this-recorder"]);
  assert.equal((await state()).choices.length, 0);
  await back();
  await choose("cancel", "Choose another recorder");
  await reconnectLast.waitFor();
  assert.equal(await stored(), saved);
  await choose("unsupported", "Choose another recorder");
  await page.getByText(/can’t import over Bluetooth/).waitFor();
  await reconnectLast.waitFor();
  assert.equal(await stored(), saved);

  account = "second-user";
  await setup("both");
  await pickRecorder.waitFor();
  assert.equal((await state()).lookups, 0);
  account = "everyone";
  for (const grants of ["denied", "none"]) {
    await setup(grants);
    await pickRecorder.waitFor();
    assert.equal((await state()).lookups, 1);
    assert.equal((await state()).opens, 0);
    assert.equal((await state()).choices.length, 0);
  }

  // A late lookup must not replace the user's more recent selection.
  await setup("slow");
  await pickRecorder.waitFor();
  await choose("different");
  await phase("select");
  await page.evaluate(() => window.releaseLookup());
  await back();
  await choose("library", "Reconnect last recorder");
  await phase("select");
  assert.deepEqual((await state()).connectedIds, ["another-recorder", "another-recorder"]);
  await setup("both");
  await choose("library", "Reconnect last recorder");
  await phase("select");
  assert.deepEqual((await state()).connectedIds, ["another-recorder"]);
  assert.equal((await state()).choices.length, 0);
  await back();
  await choose("revoked", "Reconnect last recorder");
  await pickRecorder.waitFor();
  await page.getByText(/Check Bluetooth access/).waitFor();
  await choose("library");
  await phase("select");
  await back();
  await button("Forget last recorder").click();
  await pickRecorder.waitFor();
  await setup("both");
  await pickRecorder.waitFor();
  assert.equal((await state()).lookups, 0);
  await setup("blocked");
  await choose("library");
  await phase("select");
  await back();
  await choose("library", "Reconnect last recorder");
  await phase("select");
  assert.equal((await state()).choices.length, 1);
  await back();
  await choose("offline", "Reconnect last recorder");
  await page.getByRole("alert").waitFor();
  assert.equal((await state()).choices.length, 1);
  await choose("library", "Choose a recorder");
  await phase("select");
  assert.equal((await state()).choices.length, 2);
  assert.equal(payloads.length, importedBefore);
  assert.doesNotMatch(JSON.stringify(payloads), /private-id|this-recorder|another-recorder|Brand B/);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByText(">99% free", { exact: true }).waitFor();
  // Another tab owns the device. This tab may not even open a connection.
  const other = await page.context().newPage();
  await other.route("https://mimi.test/lock", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Busy</title>" }),
  );
  await other.goto("https://mimi.test/lock");
  await other.evaluate(
    () =>
      new Promise((resolve) => {
        navigator.locks.request("openmimi-doway-gatt:this-recorder", () => {
          resolve(true);
          return new Promise(() => {});
        });
      }),
  );
  const beforeBusy = (await state()).opens;
  await button("Refresh recordings").click();
  await page.getByText(/Another tab is using this recorder/).waitFor();
  assert.equal((await state()).opens, beforeBusy);
  await other.close();
  await button("Refresh recordings").click();
  await phase("select");
  assert.equal((await state()).opens, beforeBusy + 1);
  const auto = page.getByRole("switch", { name: "Delete after import" });
  assert(!(await auto.isChecked()));
  const importedTab = page.locator(".library-tabs button").last();
  await importedTab.click();
  await file("18:34:07").check();
  await button("Free up space").click();
  await button("Delete from X Note").click();
  await page.getByText(/Couldn’t verify the saved audio/).waitFor();
  assert(!(await state()).writes.includes(13));
  assert.equal(verifications.at(-1).filename, "20261230183407.mp3");
  allowCleanup = true;
  let resumeCheck;
  waitForCheck = new Promise((resolve) => {
    resumeCheck = resolve;
  });
  await button("Free up space").click();
  await button("Delete from X Note").click();
  await phase("verifying");
  await button("Cancel").click();
  resumeCheck();
  await phase("select");
  assert(!(await state()).writes.includes(13));
  await button("Free up space").click();
  await button("Delete from X Note").click();
  await page.getByText(/Freed 107 kB/).waitFor();
  assert.deepEqual((await state()).removed, ["20261230183407"]);
  assert.equal(await file("18:34:07").count(), 0);
  assert.equal(payloads.length, importedBefore);
  await snapshot("cleaned");
  await page.locator(".library-tabs button").first().click();
  await file("10:52:49").check();
  await auto.click();
  await snapshot("automatic");
  const reads = (await state()).reads.length;
  await button("Import & delete").click();
  await page.getByText(/Freed 1.6 MB/).waitFor();
  assert.equal((await state()).reads.length, reads + 1);
  assert.equal(verifications.at(-1).sha256, payloads.at(-1).recording.externalId);
  assert.deepEqual((await state()).removed, ["20261230183407", "20261227105249"]);
  await importedTab.click();
  await file("15:15:39").check();
  await mode("lostDelete");
  await button("Free up space").click();
  await button("Delete from X Note").click();
  await page.getByText(/Couldn’t confirm deletion/).waitFor();
  assert.equal(await button("Free up space").count(), 0);
  assert.equal((await state()).writes.filter((n) => n === 13).length, 6);
  await button("Refresh recordings").click();
  await phase("select");
  assert.equal(await file("15:15:39").count(), 0);
  assert.equal((await state()).writes.filter((n) => n === 13).length, 6);
  await mode("library");
  await master.check();
  const afterLoss = (await state()).removed;
  const lastBatch = ["20261230185252", "20261229091628", "20261228163222"];
  await button("Free up space").click();
  await page
    .getByRole("dialog")
    .getByText(/Delete 3 recordings/)
    .waitFor();
  await button("Delete from X Note").click();
  await page.getByText("No recordings found.").waitFor({ timeout: 15000 });
  assert.deepEqual((await state()).removed, [...afterLoss, ...lastBatch]);
  assert.equal(payloads.length, importedBefore + 1);
  history.pop();
  // Losing an upload or stopping after a save must leave the device untouched.
  await setup();
  await choose("library");
  await phase("select");
  assert(!(await auto.isChecked()));
  failAt = payloads.length + 1;
  await auto.click();
  await button("Import & delete").click();
  await phase("retry");
  assert(!(await auto.isChecked()));
  assert(!(await state()).writes.includes(13));
  let resumeUpload;
  delayUpload = new Promise((resolve) => {
    resumeUpload = resolve;
  });
  await auto.click();
  await button("Import & delete").click();
  await phase("saving");
  await button("Stop after saving").click();
  resumeUpload();
  await phase("select");
  assert.equal(await page.locator(".library-row[data-imported=true]").count(), 6);
  assert(!(await state()).writes.includes(13));
  history.pop();
  await page.setViewportSize({ width: 375, height: 780 });
  await page.evaluate(() =>
    localStorage.setItem("openmimi-prefs", JSON.stringify({ lang: "ja", theme: "dark" })),
  );
  await setup();
  await choose("library", "Bluetooth で取り込む");
  await phase("select");
  await fit();
  await snapshot("mobile");
  await page.setViewportSize({ width: 320, height: 650 });
  await fit();
  await snapshot("narrow");
  await importedTab.click();
  await fit();
  await checkSelectionTarget(file("18:34:07"));
  await file("18:34:07").check();
  await fit();
  await snapshot("cleanup-ja");
  await button("空き容量を増やす").click();
  await page.getByRole("dialog").waitFor();
  assert(await page.getByRole("dialog").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await button("キャンセル").click();
  sources.length = 0;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "bluetooth", { value: undefined, configurable: true });
    localStorage.removeItem("openmimi-prefs");
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await setup();
  await page.locator("#recorder-pane").getByRole("button", { name: "Import audio file" }).waitFor();
  await page.getByText(/Chrome on a Mac/).waitFor();
  assert.equal(await button("Import over Bluetooth").count(), 0);
  await snapshot("unsupported");
  assert.deepEqual(errors, []);
  console.log(
    "Doway Bluetooth import, retry, verified cleanup, tab locks, live audio and hour-long transfers passed.",
  );
});
