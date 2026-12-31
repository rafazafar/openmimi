// Drives the built extension in a real Chrome, against a stand-in for the server.
//   npm run build:extension && npm run test:extension
// Chrome itself no longer loads extensions this way, so it needs Chrome for Testing: npx playwright-core install chromium
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { WebSocketServer } from "ws";

const work = mkdtempSync(path.join(tmpdir(), "openmimi-extension-")),
  dist = path.join(work, "dist"),
  shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
cpSync(path.join(import.meta.dirname, "../dist"), dist, { recursive: true });
// Nobody is there to answer Chrome's question about the address or to click the toolbar button, so the copy under test has access from the start.
const manifest = JSON.parse(readFileSync(path.join(dist, "manifest.json"), "utf8"));
writeFileSync(
  path.join(dist, "manifest.json"),
  JSON.stringify({ ...manifest, host_permissions: ["http://localhost/*", "http://127.0.0.1/*"] }),
);
const id = [...createHash("sha256").update(realpathSync(dist)).digest("hex").slice(0, 32)]
  .map((c) => String.fromCharCode(97 + parseInt(c, 16)))
  .join("");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- the server ---------- */
const server = { signedIn: true, broken: false, stuck: false, speech: "elevenlabs", records: new Map() };
const folder = (id, name, parentId, level = 2) => ({
  id,
  name,
  parentId,
  root: !parentId,
  level,
  createdAt: 0,
  ownerId: null,
  everyone: level,
  starred: false,
  given: false,
});
const read = async (req) => {
  const parts = [];
  for await (const p of req) parts.push(p);
  return Buffer.concat(parts);
};
const app = http
  .createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const url = new URL(req.url, "http://localhost"),
      [, api, kind, rec, what, n] = url.pathname.split("/");
    if (api !== "api") {
      res.writeHead(200, {
        "content-type": "text/html",
        ...(server.signedIn ? { "set-cookie": "openmimi=yes; HttpOnly; SameSite=Strict; Path=/" } : {}),
      });
      return res.end("<title>OpenMimi</title>");
    }
    const known = server.signedIn && /openmimi=yes/.test(req.headers.cookie ?? "");
    if (kind === "session")
      return send(200, {
        signedIn: known,
        missing: [],
        speech: server.speech,
        liveSpeech: server.liveSpeech,
      });
    if (!req.headers["x-requested-with"]) return send(400, { error: "Missing X-Requested-With header." });
    if (!known) return send(401, { error: "Sign in first." });
    if (server.stuck && what === "parts") return;
    if (server.broken) return send(403, { error: "Not today." });
    if (kind === "folders")
      return send(200, [
        folder("f1", "Clients", null),
        folder("f2", "Acme", "f1"),
        folder("f3", "Only to read", null, 1),
      ]);
    if (kind === "live") return send(200, { url: `ws://localhost:${app.address().port}/words` });
    if (kind === "links") {
      const id = `r${server.records.size + 1}`;
      server.records.set(id, { ...JSON.parse(await read(req)), done: true });
      return send(201, { id });
    }
    if (req.method === "POST" && !rec) {
      const id = `r${server.records.size + 1}`,
        body = JSON.parse(await read(req));
      server.records.set(id, { ...body, parts: [], done: false });
      return send(201, { id });
    }
    const r = server.records.get(rec);
    if (what === "parts") {
      r.parts[n - 1] = await read(req);
      return send(200, { partNumber: Number(n), etag: `e${n}` });
    }
    if (what === "complete") {
      await read(req);
      r.done = true;
      return send(202);
    }
    if (req.method === "DELETE") {
      server.records.delete(rec);
      return send(204);
    }
    send(404, { error: "Not found." });
  })
  .listen(0);
/** Stands in for the service that writes along. It answers every second of sound. */
new WebSocketServer({ server: app }).on("connection", (ws) => {
  let got = 0,
    loud = false;
  ws.on("message", (m) => {
    const pcm = Buffer.from(JSON.parse(m).audio_base_64, "base64");
    for (let i = 0; i + 1 < pcm.length; i += 2) loud ||= Math.abs(pcm.readInt16LE(i)) > 100;
    if (++got % 4 === 0)
      ws.send(
        JSON.stringify({
          message_type: got % 8 ? "partial_transcript" : "committed_transcript",
          text: loud ? `Heard ${got / 4} s` : "Silence",
        }),
      );
  });
});
// Quiet, because it can be heard. A tab without any sound is a separate page.
const call = http
  .createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(
      req.url === "/quiet"
        ? "<title>Quiet</title>"
        : `<title>Weekly sync / 週次</title><script>const c=new AudioContext(),o=c.createOscillator(),g=c.createGain();o.frequency.value=440;g.gain.value=.01;o.connect(g).connect(c.destination);o.start()</script>`,
    );
  })
  .listen(0);
const origin = `http://localhost:${app.address().port}`,
  meeting = `http://127.0.0.1:${call.address().port}/`;

// The same goes for the microphone.
mkdirSync(path.join(work, "profile/Default"), { recursive: true });
writeFileSync(
  path.join(work, "profile/Default/Preferences"),
  JSON.stringify({
    profile: {
      content_settings: {
        exceptions: { media_stream_mic: { [`chrome-extension://${id}/,*`]: { setting: 1 } } },
      },
    },
  }),
);

const launch = () =>
  chromium.launchPersistentContext(path.join(work, "profile"), {
    headless: false,
    executablePath: process.env.CHROME || undefined,
    ignoreDefaultArgs: ["--disable-extensions", "--mute-audio"],
    locale: process.env.LANG_UI,
    viewport: { width: 1000, height: 800 },
    colorScheme: process.env.DARK ? "dark" : "light",
    args: [
      "--headless=new",
      `--disable-extensions-except=${dist}`,
      `--load-extension=${dist}`,
      `--allowlisted-extension-id=${id}`,
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-device-for-media-stream",
      "--auto-accept-camera-and-microphone-capture",
      ...(process.env.LANG_UI ? [`--lang=${process.env.LANG_UI}`] : []),
    ],
  });
let context = await launch();
context.setDefaultTimeout(5000);
const ja = process.env.LANG_UI === "ja",
  say = (en, j) => (ja ? j : en),
  snap = (page, name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });
let failed = 0;
const step = async (name, run) => {
  try {
    await run();
    console.log("✓", name);
  } catch (e) {
    failed++;
    console.log("✗", name, "\n ", e.message.split("\n").slice(0, 6).join("\n  "));
  }
};
const worker = async () =>
  context.serviceWorkers().find((w) => w.url().includes(id)) ?? context.waitForEvent("serviceworker");
/** Playwright cannot reach the small window behind the toolbar button, so its page opens in a tab and is told which tab it belongs to. */
async function popup(tab, change = {}) {
  await tab.bringToFront();
  const [on] = await (
      await worker()
    ).evaluate(() => chrome.tabs.query({ active: true, currentWindow: true })),
    page = await context.newPage();
  await page.addInitScript(
    (t) => {
      chrome.tabs.query = async () => [t];
    },
    { ...on, ...change },
  );
  await page.setViewportSize({ width: 340, height: 560 });
  await page.goto(`chrome-extension://${id}/popup.html`);
  return page;
}
/** How loud the test tone is, and everything else, in decibels. */
const listen = (page, bytes) =>
  page.evaluate(
    async (list) => {
      const a = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(new Uint8Array(list).buffer),
        x = a.getChannelData(0),
        k = 2 * Math.cos((2 * Math.PI * 440) / a.sampleRate),
        size = 4800,
        tones = [];
      let total = 0;
      for (const v of x) total += v * v;
      for (let at = 0; at + size <= x.length; at += size) {
        let p = 0,
          q = 0;
        for (let i = 0; i < size; i++) {
          const s = x[at + i] + k * p - q;
          q = p;
          p = s;
        }
        tones.push((p * p + q * q - k * p * q) / ((size * size) / 4));
      }
      const db = (v) => 10 * Math.log10(v + 1e-12),
        tone = tones.reduce((s, v) => s + v, 0) / tones.length / 2;
      return {
        seconds: a.duration,
        tone: db(tone),
        rest: db(Math.max(0, total / x.length - tone)),
        last: db(tones.at(-3) / 2),
      };
    },
    [...bytes],
  );
const record = () => [...server.records.values()].at(-1);
const until = async (what, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await what()) return;
  throw new Error(`Waited too long: ${what}`);
};
const badge = async () => (await worker()).evaluate(() => chrome.action.getBadgeText({}));

try {
  let setup;
  await step(
    "setup opens after installing, and turns down what is not an address or not OpenMimi",
    async () => {
      await worker();
      await until(() => context.pages().some((p) => p.url().includes("setup.html")));
      setup = context.pages().find((p) => p.url().includes("setup.html"));
      await setup.setViewportSize({ width: 1000, height: 800 });
      await snap(setup, "setup-new");
      const box = setup.getByRole("textbox"),
        go = setup.getByRole("button", { name: say("Connect", "接続"), exact: true });
      await box.fill("nonsense");
      await go.click();
      await setup.getByText(say("Enter the address you open", "OpenMimi を開くときのアドレス")).waitFor();
      await box.fill(`http://localhost:${call.address().port}`);
      await go.click();
      await setup.getByText(say("but it is not OpenMimi", "OpenMimi ではないようです")).waitFor();
    },
  );
  await step("setup connects, then notices the sign-in when the person comes back", async () => {
    server.signedIn = false;
    await setup.getByRole("textbox").fill(`${origin}/m/some-page`);
    await setup.getByRole("button", { name: say("Connect", "接続"), exact: true }).click();
    const signIn = setup.getByRole("button", {
      name: say("Open OpenMimi and sign in", "OpenMimi を開いてサインイン"),
    });
    await until(() => signIn.isEnabled());
    server.signedIn = true;
    const site = await context.newPage();
    await site.goto(origin);
    await site.close();
    await setup.evaluate(() => dispatchEvent(new Event("focus")));
    await setup.getByText(say("Ready to record", "録音の準備ができました")).waitFor();
    if (await setup.getByRole("button", { name: say("Allow microphone", "マイクを許可") }).count())
      await setup.getByRole("button", { name: say("Allow microphone", "マイクを許可") }).click();
    await until(async () => (await setup.locator("li.done").count()) === 3);
    await snap(setup, "setup-done");
  });
  let tab = await context.newPage();
  await tab.goto(meeting);
  await wait(800);

  await step("records the tab and the microphone, through a page change and a sleeping worker", async () => {
    let p = await popup(tab);
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).waitFor();
    await wait(300);
    await snap(p, "popup-start");
    assert.equal(await p.getByRole("textbox").inputValue(), "Weekly sync / 週次");
    const places = await p.getByRole("combobox").nth(1).locator("option").allTextContents();
    assert.deepEqual(places.slice(1), ["Clients", "Clients / Acme"]);
    await p.getByRole("combobox").nth(1).selectOption("f2");
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).click();
    await p.getByRole("timer").waitFor();
    await wait(2500);
    await snap(p, "popup-recording");
    await p.close();
    assert.equal(await badge(), "REC");
    await tab.goto(`${meeting}next`);
    const cdp = await context.newCDPSession(setup);
    await cdp.send("ServiceWorker.enable");
    await cdp.send("ServiceWorker.stopAllWorkers");
    await wait(4000);
    await setup.evaluate(() =>
      chrome.runtime.sendMessage({ to: "background", do: "badge", at: "recording" }),
    );
    await wait(500);
    const opened = context.waitForEvent("page", { predicate: (x) => x.url().startsWith(`${origin}/m/`) });
    await setup.evaluate(() => chrome.runtime.sendMessage({ to: "recorder", do: "finish" }));
    await opened;
    await until(async () => (await badge()) === "");
    const r = record();
    assert.equal(r.done, true);
    assert.equal(r.filename, "Weekly sync / 週次.webm");
    assert.equal(r.folderId, "f2");
    assert.equal(r.contentType, "audio/webm");
    const heard = await listen(setup, Buffer.concat(r.parts));
    console.log("   ", JSON.stringify(heard));
    assert.ok(heard.seconds > 6 && heard.seconds < 12, "length");
    assert.ok(heard.tone > -55, "the tab is heard");
    assert.ok(heard.last > -55, "the tab is still heard at the end");
    assert.ok(heard.rest > -45, "the microphone is heard");
    await until(() =>
      setup.evaluate(
        async () => !(await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length,
      ),
    );
  });
  await step("records without the microphone, leaves pauses out, and stops when the tab closes", async () => {
    const other = await context.newPage();
    await other.goto(meeting);
    await wait(500);
    const p = await popup(other);
    await p.getByRole("switch").click();
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).click();
    await p.getByRole("timer").waitFor();
    await wait(2000);
    await p.getByRole("button", { name: say("Pause", "一時停止") }).click();
    await p.getByText(say("Paused", "一時停止中")).waitFor();
    assert.equal(await badge(), "II");
    await wait(3000);
    await p.getByRole("button", { name: say("Resume", "再開") }).click();
    await wait(1500);
    await p.close().catch(() => {});
    const before = server.records.size;
    await other.close();
    await until(() => server.records.size > before && record().done);
    const heard = await listen(setup, Buffer.concat(record().parts));
    console.log("   ", JSON.stringify(heard));
    assert.ok(heard.seconds > 2.5 && heard.seconds < 6, "the pause is left out");
    assert.ok(heard.tone > -55, "the tab is heard");
    assert.ok(heard.rest < -50, "the microphone is not");
  });
  await step("discards after asking", async () => {
    const before = server.records.size,
      p = await popup(tab);
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).click();
    await p.getByRole("timer").waitFor();
    await p.getByRole("button", { name: say("Discard", "破棄") }).click();
    await p.getByRole("alertdialog").waitFor();
    await snap(p, "popup-discard");
    await p.getByRole("button", { name: say("Discard", "破棄") }).click();
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).waitFor();
    assert.equal(await p.getByText(say("Not uploaded yet", "未アップロードの録音")).count(), 0);
    assert.equal(server.records.size, before);
    await p.close();
  });
  await step("keeps a recording the server refused, and uploads it later", async () => {
    let p = await popup(tab);
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).click();
    await p.getByRole("timer").waitFor();
    await wait(1500);
    server.broken = true;
    const before = server.records.size;
    await p.getByRole("button", { name: say("Finish and transcribe", "終了して文字起こし") }).click();
    await p.getByText(say("it is safe in this browser", "このブラウザに保存されています")).waitFor();
    await wait(300);
    await snap(p, "popup-failed");
    assert.equal(await badge(), "!");
    await p.close();
    server.broken = false;
    p = await popup(tab);
    await p.getByRole("button", { name: say("Upload", "アップロード"), exact: true }).click();
    await until(() => server.records.size > before && record().done);
    await until(() => setup.evaluate(async () => !(await navigator.locks.query()).held.length));
    await p.close().catch(() => {});
    p = await popup(tab);
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).waitFor();
    assert.equal(await p.getByText(say("Not uploaded yet", "未アップロードの録音")).count(), 0);
    await p.close();
  });
  await step("lets go of an upload that hangs, and still knows about it after Chrome restarts", async () => {
    let p = await popup(tab);
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).click();
    await p.getByRole("timer").waitFor();
    await wait(1000);
    server.stuck = true;
    await p.getByRole("button", { name: say("Finish and transcribe", "終了して文字起こし") }).click();
    const later = p.getByRole("button", { name: say("Upload later", "後でアップロード") }),
      half = server.records.size + 1;
    await until(() => server.records.size === half);
    assert.equal(await later.count(), 0);
    await later.waitFor({ timeout: 12_000 });
    await snap(p, "popup-uploading");
    await later.click();
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).waitFor();
    await p.getByText(say("Not uploaded yet", "未アップロードの録音")).waitFor();
    assert.equal(await badge(), "!");
    server.stuck = false;
    assert.equal(server.records.size, half - 1);
    await context.close();
    context = await launch();
    context.setDefaultTimeout(5000);
    await until(async () => (await badge()) === "!");
    setup = await context.newPage();
    await setup.goto(`chrome-extension://${id}/setup.html`);
    await setup.setViewportSize({ width: 1000, height: 800 });
    // This browser forgets a sign-in that has no end date.
    const site = await context.newPage();
    await site.goto(origin);
    await site.close();
    tab = await context.newPage();
    await tab.goto(meeting);
    await wait(500);
    const before = server.records.size;
    p = await popup(tab);
    await p.getByRole("button", { name: say("Upload", "アップロード"), exact: true }).click();
    await until(() => server.records.size > before && record().done);
    await until(async () => (await badge()) === "");
    await p.close().catch(() => {});
  });
  await step("shows the words while recording, and sends them nowhere before being asked", async () => {
    // The server uses a separate live connection. Video links still need the recorded speech engine.
    server.speech = "cloudflare";
    server.liveSpeech = true;
    const p = await popup(tab, { url: "https://www.youtube.com/watch?v=abcdefghijk", title: "A talk" });
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).click();
    await p.getByRole("timer").waitFor();
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 380, height: 700 });
    await panel.goto(`chrome-extension://${id}/panel.html`);
    await panel.getByRole("button", { name: say("Live transcript", "リアルタイム文字起こし") }).waitFor();
    await wait(1500);
    assert.equal(
      await setup.evaluate(() => chrome.runtime.sendMessage({ to: "recorder", do: "words" })),
      null,
    );
    await p.bringToFront();
    await p.getByRole("button", { name: say("Live transcript", "リアルタイム文字起こし") }).click();
    await panel.getByText("Heard 4 s").waitFor({ timeout: 12_000 });
    await snap(panel, "panel");
    await until(() =>
      setup.evaluate(
        async () => (await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] })).length > 0,
      ),
    );
    const before = server.records.size;
    await panel.getByRole("button", { name: say("Finish and transcribe", "終了して文字起こし") }).click();
    await until(() => server.records.size > before && record().done);
    await panel.getByText(say("Start a recording with", "ツールバーの OpenMimi")).waitFor();
    await p.close().catch(() => {});
    server.speech = "elevenlabs";
    server.liveSpeech = false;
    server.broken = true;
    const q = await popup(tab);
    await q
      .getByRole("button", { name: say("Start recording", "録音を開始") })
      .or(q.getByRole("alert"))
      .first()
      .waitFor();
    server.broken = false;
    await q.reload();
    await q.getByRole("button", { name: say("Start recording", "録音を開始") }).click();
    await q.getByRole("timer").waitFor();
    await panel.getByText(say("needs an OpenMimi that uses", "を利用する OpenMimi が必要です")).waitFor();
    await wait(800);
    for (const x of [q, panel])
      assert.equal(
        await x.getByRole("button", { name: say("Live transcript", "リアルタイム文字起こし") }).count(),
        0,
      );
    server.broken = true;
    await panel.getByRole("button", { name: say("Finish and transcribe", "終了して文字起こし") }).click();
    await panel.getByText(say("safe in this browser", "このブラウザに保存されています")).waitFor();
    server.broken = false;
    delete server.liveSpeech;
    // The panel and the popup update separately. The live view also has a Discard button.
    const discardSaved = q.locator(".leftovers").getByRole("button", { name: say("Discard", "破棄") });
    await discardSaved.click();
    await discardSaved.click();
    await until(async () => (await badge()) === "");
    await panel.close();
    await q.close();
  });
  await step("takes a video from its address, and can still record the page instead", async () => {
    let p = await popup(tab, { url: "https://www.youtube.com/watch?v=abcdefghijk&list=x", title: "A talk" });
    await p.getByRole("button", { name: say("Record the sound instead", "代わりに音声を録音") }).waitFor();
    await wait(200);
    await snap(p, "popup-video");
    await p.getByRole("combobox").nth(1).selectOption("f2");
    await p.getByRole("button", { name: say("Transcribe this video", "この動画を文字起こし") }).click();
    await until(() => record().url);
    assert.deepEqual(
      [record().url, record().folderId],
      ["https://www.youtube.com/watch?v=abcdefghijk", "f2"],
    );
    await until(() => context.pages().some((x) => x.url() === `${origin}/m/r${server.records.size}`));
    await p.close().catch(() => {});
    p = await popup(tab, { url: "https://www.youtube.com/watch?v=abcdefghijk" });
    await p.getByRole("button", { name: say("Record the sound instead", "代わりに音声を録音") }).click();
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).waitFor();
    await p.close();
    p = await popup(tab, { url: "https://www.youtube.com/feed/you" });
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).waitFor();
    await p.close();
  });
  await step(
    "says so when nobody is signed in, and when Chrome does not allow recording a page",
    async () => {
      server.signedIn = false;
      let p = await popup(tab);
      await p.getByRole("button", { name: say("Sign in", "サインイン"), exact: true }).waitFor();
      await snap(p, "popup-signed-out");
      await p.close();
      server.signedIn = true;
      const own = await context.newPage();
      await own.goto("chrome://version");
      p = await popup(own);
      await p.getByText(say("Open the tab with your meeting", "会議のタブを開いてから")).waitFor();
      await snap(p, "popup-chrome-page");
      await p.close();
    },
  );
  await step("warns about a tab without sound", async () => {
    const quiet = await context.newPage();
    await quiet.goto(`${meeting}quiet`);
    const p = await popup(quiet);
    await p.getByRole("button", { name: say("Start recording", "録音を開始") }).click();
    await p
      .getByText(say("No sound has come from this tab", "このタブからまだ音声が聞こえません"))
      .waitFor({ timeout: 20_000 });
    await snap(p, "popup-silent");
    await setup.evaluate(() => chrome.runtime.sendMessage({ to: "recorder", do: "discard" }));
  });
} finally {
  await context.close();
  app.close();
  app.closeAllConnections();
  call.close();
  call.closeAllConnections();
  rmSync(work, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);
