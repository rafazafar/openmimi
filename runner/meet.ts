import { launchOptions } from "./google.ts";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { meetLink, type Failure, type Phase } from "../shared/runner.ts";
import { wait, type Sink } from "./audio.ts";

export async function join(
  page: Page,
  ja: boolean,
  signal: AbortSignal,
  phase: (p: Phase) => void,
  timeout = 600000,
  step: (stage: string) => void = () => {},
  authenticated = false,
): Promise<Failure | undefined> {
  const name = ja ? "OpenMimi • 録音中" : "OpenMimi • Recording";
  const input = page.getByRole("textbox", { name: /your name|名前/i }).first();
  const denied = page
    .getByText(/can't join|denied|not allowed|couldn.t join|can.t enter|参加できません|拒否されました/i)
    .first();
  const leave = page.getByRole("button", { name: /leave call|通話から退出/i }).first();
  const ask = page.getByRole("button", { name: /ask to join|join now|参加をリクエスト|今すぐ参加/i }).first();
  const withoutDevices = page
    .getByRole("button", { name: /continue without microphone and camera|マイクとカメラを使用せずに続行/i })
    .first();
  const blocked = page
    .getByRole("heading", {
      name: /can.t join this video call|can.t join this meeting|このビデオ通話に参加できません|この会議に参加できません/i,
    })
    .first();
  step("prejoin");
  const ready = authenticated ? input.or(ask) : input;
  await withoutDevices.or(blocked).or(ready).first().waitFor({ timeout: 30000 });
  if (await withoutDevices.isVisible()) {
    step("continue-without-devices");
    await withoutDevices.click({ timeout: 5000 });
  }
  await blocked.or(ready).first().waitFor({ timeout: 15000 });
  if (await blocked.isVisible()) return "guest-blocked";
  if (authenticated && (await input.isVisible())) return "signin-required";
  if (!authenticated) {
    step("guest-name");
    await input.fill(name, { timeout: 5000 });
  }
  step("request-entry");
  await ask.click({ timeout: 15000 });
  step("admission");
  phase("lobby");
  const deadline = Date.now() + timeout;
  while (!(await leave.isVisible())) {
    if (signal.aborted) return;
    if (await denied.isVisible()) return "refused";
    if (Date.now() >= deadline) return "not-admitted";
    await wait(250);
  }
  phase("announcing");
  step("open-chat");
  const toggle = page.getByRole("button", {
    name: /^(chat( with (everyone|all))?|in.call messages|参加者全員とチャット|チャット|通話中のメッセージ)(?:\s*\(.*\))?$/i,
  });
  await toggle.waitFor({ timeout: 10000 });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click({ timeout: 5000 });
  const message = ja ? "🔴 OpenMimi がこの会議を録音中です。" : "🔴 OpenMimi is recording this meeting.";
  // Prefer the relationship between the chat toggle and its panel. Some Meet layouts
  // only label the editor. Never fall back to an arbitrary page-wide editable field.
  const panelId = await toggle.getAttribute("aria-controls");
  const panel =
    panelId && /^[\w:-]+$/.test(panelId)
      ? page.locator(`[id="${panelId}"]`)
      : page.locator('[role="region"],[role="dialog"],aside,section').filter({
          has: page.getByRole("heading", {
            name: /^(in.call messages|meeting chat|chat|通話中のメッセージ|チャット)$/i,
          }),
        });
  const editor = panel.locator("textarea,[contenteditable=true],[role=textbox]").filter({ visible: true });
  const labeled = page.getByRole("textbox", {
    name: /^(send|write|type|enter) (a |your )?message|^(全員に)?メッセージを(送信|入力)/i,
  });
  const chat = editor.or(labeled).filter({ visible: true });
  const notices = page
    .getByText(message, { exact: true })
    .and(
      page.locator(
        ":not(textarea, input, [contenteditable], [contenteditable] *, [role=textbox], [role=textbox] *)",
      ),
    )
    .filter({ visible: true });

  step("write-notice");
  await chat.waitFor({ timeout: 15000 });
  const previous = await notices.count();
  await chat.fill(message, { timeout: 5000 });
  const send = panel.getByRole("button", { name: /^(send( a message)?|送信|メッセージを送信)$/i });
  if (await send.isVisible()) await send.click({ timeout: 5000 });
  else await chat.press("Enter", { timeout: 5000 });
  step("confirm-notice");
  await notices.nth(previous).waitFor({ timeout: 10000 });
  if (signal.aborted || !(await leave.isVisible())) return;
  step("capture");
  phase("recording");
  await page.evaluate(() => window.startCapture());
  while (!signal.aborted && (await leave.isVisible())) await wait(400);
  if (await leave.isVisible()) await leave.click({ timeout: 2000 }).catch(() => {});
  return;
}
declare global {
  interface Window {
    startCapture: () => Promise<void>;
    receivePCM: (data: string) => void;
  }
}
// Only emit fixed labels. Playwright exception messages can contain private call data.
export async function meetSignals(page: Page) {
  const signals: string[] = [];
  for (const [label, pattern] of [
    ["sign-in-required", /sign in to join|must sign in|sign in with a google account|ログインが必要/i],
    ["guest-blocked", /can.t join|not allowed to join|can.t enter|参加できません/i],
    ["invalid-code", /invalid meeting|check your meeting code|meeting code.*expired/i],
    ["unsupported-browser", /browser.*(supported|compatible)|use a supported browser/i],
    ["verification", /not a robot|verify you.re human|unusual traffic/i],
    ["permission-prompt", /allow.*microphone|continue without microphone|use microphone and camera/i],
    ["join-button", /ask to join|join now|参加をリクエスト|今すぐ参加/i],
  ] as const) {
    if (
      await page
        .getByText(pattern)
        .first()
        .isVisible()
        .catch(() => false)
    )
      signals.push(label);
  }
  return signals;
}

export async function meet(
  url: string,
  ja: boolean,
  push: Sink,
  signal: AbortSignal,
  phase: (p: Phase) => void,
  profile?: BrowserContext,
) {
  if (!meetLink(url) || meetLink(url) !== url) return "refused";
  if (signal.aborted) return;
  const started = Date.now();
  let stage = "launch";
  const step = (next: string) => {
    stage = next;
    console.info("Meet", stage, Date.now() - started, "ms");
  };
  step("launch");
  const browser = profile ? undefined : await chromium.launch(launchOptions);
  let page: Page | undefined;
  const cleanup = async () => {
    await page?.close().catch(() => {});
    await browser?.close().catch(() => {});
  };
  if (signal.aborted) {
    await cleanup();
    return;
  }
  const close = () => void cleanup();
  signal.addEventListener("abort", close, { once: true });
  let blockedNavigation = false;
  try {
    step("create-page");
    page = profile
      ? await profile.newPage()
      : await browser!.newPage({ locale: "en-US", permissions: [], serviceWorkers: "block" });
    await page.route("**/*", (route) => {
      const u = new URL(route.request().url());
      const allowed =
        u.protocol === "https:" &&
        !u.port &&
        /(^|\.)(google\.com|googleapis\.com|gstatic\.com|googleusercontent\.com)$/.test(u.hostname);
      if (route.request().isNavigationRequest() && u.hostname !== "meet.google.com") blockedNavigation = true;
      return allowed && (!route.request().isNavigationRequest() || u.hostname === "meet.google.com")
        ? route.continue()
        : route.abort();
    });
    let recording = false;
    await page.exposeFunction("receivePCM", (data: string) => {
      if (recording && !signal.aborted && page?.url().startsWith(url)) push(Buffer.from(data, "base64"));
    });
    await installCapture(page);
    step("navigate");
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    console.info("Meet HTTP", response?.status());
    const result = await join(
      page,
      ja,
      signal,
      (p) => {
        recording = p === "recording";
        phase(p);
      },
      undefined,
      step,
      !!profile,
    );
    if (result) console.warn("Meet", stage, result, Date.now() - started, "ms");
    return result;
  } catch (error) {
    if (signal.aborted) return;
    const kind =
      error instanceof Error
        ? (error.message.match(/net::ERR_[A-Z_]+/)?.[0] ??
          (error.name === "TimeoutError" ? "timeout" : "browser-error"))
        : "unknown";
    const signals = page && !page.isClosed() ? await meetSignals(page) : ["page-unavailable"];
    console.error("Meet failed", {
      stage,
      kind,
      elapsedMs: Date.now() - started,
      blockedNavigation,
      signals,
    });
    if (["open-chat", "write-notice", "confirm-notice"].includes(stage)) return "notice-failed";
    return "refused";
  } finally {
    signal.removeEventListener("abort", close);
    await cleanup();
  }
}

export function installCapture(page: Page) {
  // Collect only incoming WebRTC audio. No microphone or camera permission is granted.
  return page.addInitScript(() => {
    const tracks = new Set<MediaStreamTrack>();
    let context: AudioContext | undefined;
    const attach = (track: MediaStreamTrack) => {
      if (!context || track.readyState !== "live") return;
      context.createMediaStreamSource(new MediaStream([track])).connect(bus!);
    };
    let bus: ScriptProcessorNode;
    const Original = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Original {
      constructor(config?: RTCConfiguration) {
        super(config);
        this.addEventListener("track", (e) => {
          if (e.track.kind !== "audio" || tracks.has(e.track)) return;
          tracks.add(e.track);
          e.track.addEventListener("ended", () => tracks.delete(e.track), { once: true });
          attach(e.track);
        });
      }
    };
    window.startCapture = async () => {
      context = new AudioContext({ sampleRate: 16000 });
      bus = context.createScriptProcessor(4096, 1, 1);
      bus.onaudioprocess = (e) => {
        if (!tracks.size) return;
        const samples = Int16Array.from(e.inputBuffer.getChannelData(0), (x) =>
          Math.min(32767, Math.max(-32768, x * 32768)),
        );
        window.receivePCM(btoa(String.fromCharCode(...new Uint8Array(samples.buffer))));
      };
      bus.connect(context.destination);
      tracks.forEach(attach);
      await context.resume();
    };
  });
}
