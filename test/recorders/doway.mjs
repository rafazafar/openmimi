import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { session } from "../factories/user.mjs";
import { recorderPage, withBrowser } from "../helpers/browser.mjs";

// Only the browser's BLE boundary is simulated. Use the production picker, protocol,
// integrity checks, upload client and UI, with no radio or network access.
function bluetooth() {
  const test = (window.card = { mode: "oem", choices: [], writes: [], offsets: [], closes: 0, opens: 0 });
  const id = (n) => "0000b0b" + n + "-0000-1000-8000-00805f9b34fb";
  const ascii = (text) => new TextEncoder().encode(text);
  const asU32 = (n) => [n >>> 24, n >>> 16, n >>> 8, n & 255];
  function sample(frames) {
    const bytes = new Uint8Array(144 * frames + 40);
    for (let i = 0; i < bytes.length; i += 144) bytes.set([255, 243, 72, 196], i);
    return bytes;
  }
  let audio = sample(80);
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
  function select() {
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
    device.name = test.mode === "oem" || test.mode === "otherLive" ? "Brand B" : "X Note";
    device.gatt = {
      connected: false,
      async connect() {
        this.connected = true;
        test.opens++;
        return this;
      },
      async getPrimaryService(uuid) {
        if (uuid !== id(0)) throw Error("unexpected service");
        return service;
      },
      disconnect() {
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
          status[9] = 62;
          status[10] = ["live", "otherLive"].includes(test.mode) ? 1 : 0;
          return send(status);
        }
        case 10:
          for (const [date, size] of [
            ["20260607120301", 0],
            ["20260607120501", 256 * 1024 ** 2 + 1],
            ["20260607120401", audio.length],
          ])
            send([1, ...ascii(date), ...asU32(size), 0]);
          return send([2]);
        case 11: {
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
}

await withBrowser(async (browser) => {
  const { page, errors } = await recorderPage(browser, 5000);
  const sources = [],
    payloads = [],
    uploads = [];
  const snapshot = async (name) => {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/doway-" + name + ".png",
        animations: "disabled",
        fullPage: true,
      });
  };
  await page.route("**/*", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path === "/recorders") return route.fulfill({ path: "dist/index.html" });
    if (path.startsWith("/p/assets/")) return route.fulfill({ path: "dist" + path });
    if (path === "/api/session") return route.fulfill({ json: session() });
    if (path === "/api/recorders") return route.fulfill({ json: { adapters: [], sources } });
    if (path === "/api/recorders/connections") {
      const data = req.postDataJSON();
      const connection = { ...data, revision: 1, managedBy: "user", id: "card", status: "untested" };
      sources.push(connection);
      return route.fulfill({ status: 201, json: { connection } });
    }
    if (path === "/api/recorders/card/import") {
      payloads.push(req.postDataJSON());
      if (payloads.length === 1)
        return route.fulfill({ status: 409, json: { code: "configuration_changed" } });
      return route.fulfill({
        status: 201,
        json: { status: "pending", id: "meeting", claim: "local", partSize: 8 * 1024 ** 2 },
      });
    }
    if (path.startsWith("/api/recorders/card/uploads/meeting/parts/")) {
      uploads.push(req.postDataBuffer());
      return route.fulfill({ json: { partNumber: Number(path.split("/").at(-1)), etag: "part" } });
    }
    if (path === "/api/recorders/card/uploads/meeting/finish")
      return route.fulfill({ status: 202, json: { status: "created", id: "meeting" } });
    return route.fulfill({ json: [] });
  });
  const mode = async (value) =>
    page.evaluate((mode) => {
      window.card.mode = mode;
    }, value);
  const state = () => page.evaluate(() => window.card);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const phase = (p) => page.locator('.doway[data-phase="' + p + '"]').waitFor();
  const choose = async (name) => {
    await mode(name);
    await button("Choose recorder").click();
  };
  const valid = page.getByRole("radio", { name: /12:04:01/ });
  const setup = async () => {
    await page.goto("https://mimi.test/recorders");
    await page.locator(".more-recorders").click();
    await page.locator("#choice-doway").click();
  };
  await page.addInitScript(bluetooth);
  await setup();
  await button("Set up Bluetooth import").click();
  assert(await button("Save settings").isDisabled());
  await page.getByLabel("Allow experimental Bluetooth access").check();
  await button("Save settings").click();
  await phase("idle");
  assert.equal(sources.length, 1);
  assert.deepEqual(sources[0].paths, ["doway-gatt"]);
  assert(sources[0].options.experimental && sources[0].options.unofficial);
  assert.equal((await state()).choices.length, 0);
  await choose("cancel");
  await phase("idle");
  const [pick] = (await state()).choices;
  assert(pick.filters.some((f) => f.namePrefix === "X Note"));
  assert(pick.filters.some((f) => f.services?.[0] === pick.optionalServices[0]));
  await choose("unsupported");
  await page.getByText(/did not match the DOWAY protocol/).waitFor();
  assert.deepEqual((await state()).writes, []);
  await page.getByLabel("Show all Bluetooth devices").check();
  await choose("oem");
  await phase("select");
  assert((await state()).choices.at(-1).acceptAllDevices);
  await page.getByText(/Unverified device/).waitFor();
  await page.getByText("Compatibility details").click();
  assert.doesNotMatch(await page.locator(".doway").innerText(), /private-id|Brand B/);
  assert(await page.getByRole("radio", { name: /Not ready/ }).isDisabled());
  assert(await page.getByRole("radio", { name: /Over 256/ }).isDisabled());
  assert(await button("Import recording").isDisabled());
  await valid.check();
  await snapshot("list");
  const previous = (await state()).choices.length;
  await button("Refresh recordings").click();
  await phase("select");
  assert.equal((await state()).choices.length, previous);
  assert(await button("Import recording").isDisabled());
  await mode("pause");
  await valid.check();
  await button("Import recording").click();
  await phase("downloading");
  await page.waitForFunction(() => window.card.writes.includes(11));
  await button("Cancel").click();
  await phase("idle");
  assert.equal(payloads.length, 0);
  await mode("corrupt");
  await button("Reconnect last recorder").click();
  await phase("select");
  assert.equal((await state()).choices.length, previous);
  await valid.check();
  await button("Import recording").click();
  await page.getByText(/did not pass the integrity check/).waitFor();
  assert.equal(payloads.length, 0);
  await choose("oem");
  await valid.check();
  await button("Import recording").click();
  const retry = page.getByRole("button", { name: /Retry import/ });
  await retry.waitFor();
  const opens = (await state()).opens;
  await retry.click();
  await page.getByText("Open meeting").waitFor();
  assert.equal((await state()).opens, opens);
  assert.equal(payloads[1].attempt, payloads[0].attempt);
  assert.equal(payloads[0].expectedFolderId, null);
  assert.equal(payloads[1].recording.provider, "doway");
  assert.equal(payloads[1].recording.audio.contentType, "audio/mpeg");
  assert.equal(payloads[1].recording.audio.size, 144 * 80 + 40);
  assert.equal(payloads[1].recording.externalId, createHash("sha256").update(uploads[0]).digest("hex"));
  assert.doesNotMatch(JSON.stringify(payloads), /private-id|Brand B/);
  await choose("otherLive");
  await page.getByText(/Recording in progress/).waitFor();
  assert.equal(await button("Capture live audio").count(), 0);
  await button("Cancel").click();
  await choose("live");
  await button("Capture live audio").click();
  await button("End copy and review").click();
  await phase("review");
  assert.equal(uploads.length, 1);
  await button("Import recording").click();
  await page.getByText("Open meeting").waitFor();
  assert.equal(uploads[1].length, 144 * 79);
  // Interrupt an hour of audio after 8 MiB. Resume on the same device and upload in two parts.
  await choose("hour");
  await valid.check();
  const choices = (await state()).choices.length;
  await button("Import recording").click();
  await page.getByText("Open meeting").waitFor({ timeout: 15000 });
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
  await page.setViewportSize({ width: 375, height: 780 });
  await page.evaluate(() =>
    localStorage.setItem("openmimi-prefs", JSON.stringify({ lang: "ja", theme: "dark" })),
  );
  await page.reload();
  await page.locator("#choice-doway").click();
  await button("レコーダーを選択").click();
  await phase("select");
  await page.getByText(/動作未確認/).waitFor();
  await snapshot("mobile");
  assert(await page.locator(".doway").evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  sources.length = 0;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "bluetooth", { value: undefined, configurable: true });
    localStorage.removeItem("openmimi-prefs");
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await setup();
  await page.locator("#recorder-pane").getByRole("button", { name: "Import audio file" }).waitFor();
  assert.equal(await button("Set up Bluetooth import").count(), 0);
  assert.deepEqual(errors, []);
  console.log("DOWAY setup, saved and live MP3, hour-long multipart import, retry and fallback passed.");
});
