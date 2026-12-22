import { setServer, upload } from "../src/api";
import { message, T } from "../src/prefs";
import { discard, handOver, record, type Recorder, unsaved } from "../src/recorder";
import { answer, type Choice, type Reply, type State, tell } from "./messages";
import { savedServer } from "./server";

type Recording = { recorder: Recorder; name: string; warnings: string[]; heard: () => boolean; close: () => void };
let now: { at: "idle" } | ({ at: "recording" } & Recording) | Extract<State, { at: "uploading" | "failed" }> = { at: "idle" };
const badge = (at: "recording" | "paused" | "uploading" | "failed" | "idle") => tell({ to: "background", do: "badge", at });

/** Chrome silences a tab while it is captured, so the sound is played back here. */
function playBack(tab: MediaStream) {
  const context = new AudioContext(), sound = context.createMediaStreamSource(tab), meter = context.createAnalyser(), samples = new Float32Array(meter.fftSize);
  sound.connect(context.destination); sound.connect(meter);
  let any = false;
  const timer = setInterval(() => { meter.getFloatTimeDomainData(samples); any ||= samples.some((v) => Math.abs(v) > .0005); }, 200);
  return { heard: () => any, close: () => { clearInterval(timer); void context.close(); } };
}

async function start(stream: string, { name, language, folder, mic }: Choice): Promise<Reply> {
  if (now.at === "recording" || now.at === "uploading") return { problem: T("A recording is already in progress.", "すでに録音中です。") };
  const tab = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: stream } } } as unknown as MediaStreamConstraints), played = playBack(tab);
  const warnings: string[] = [];
  try {
    const recorder = await record({ tab: true, opened: tab, mic, name, language, folder, camera: false, picture: false, screen: false, live: false }, (w) => warnings.push(w), () => undefined);
    now = { at: "recording", recorder, name, warnings, ...played };
    // Closing the tab ends the meeting.
    tab.getAudioTracks()[0]!.addEventListener("ended", () => void finish());
  } catch (e) { tab.getTracks().forEach((t) => t.stop()); played.close(); throw e; }
  await badge("recording");
  return {};
}

async function finish() {
  if (now.at !== "recording") return;
  const { recorder, name, close } = now;
  now = { at: "uploading", name, fraction: 0 };
  await recorder.stop(); close();
  await send(recorder.saved.id);
}

/** Uploads a stored recording. It stays stored until the server has all of it. */
async function send(id: string) {
  now = { at: "uploading", name: now.at === "uploading" ? now.name : "", fraction: 0 };
  const saved = (await unsaved()).find((r) => r.id === id), server = savedServer();
  if (!saved || !server) { now = { at: "idle" }; return void tell({ to: "background", do: "done" }); }
  const name = saved.name ?? "OpenMimi";
  now = { at: "uploading", name, fraction: 0 }; setServer(server); await badge("uploading");
  let made = "", problem = "";
  await handOver(saved, async (file) => {
    try { made = await upload(file, file.name, saved.language ?? "ja+en", saved.folder ?? null, (fraction) => { now = { at: "uploading", name, fraction }; }); return true; }
    catch (e) { problem = message(e); return false; }
  }).catch((e: unknown) => { problem ||= message(e); });
  if (made) { now = { at: "idle" }; void tell({ to: "background", do: "done", open: `${server}/m/${made}` }); }
  else { now = { at: "failed", problem }; void badge("failed"); }
}

function state(): State {
  if (now.at !== "recording") return now;
  const { recorder: r, name, warnings, heard } = now;
  return { at: "recording", name, seconds: r.seconds(), level: r.level(), paused: r.paused, warnings, silent: !heard() && r.seconds() > 15 };
}

answer("recorder", async (m) => {
  switch (m.do) {
    case "state": return state();
    case "start": return start(m.stream, m.choice).catch((e: unknown) => ({ problem: message(e) }));
    case "send": if (now.at === "idle" || now.at === "failed") void send(m.id); return {};
    case "finish": void finish(); return {};
    case "pause": case "resume": if (now.at === "recording") { now.recorder[m.do](); await badge(m.do === "pause" ? "paused" : "recording"); } return {};
    case "discard":
      if (now.at === "recording") { const { recorder, close } = now; await recorder.stop(); close(); await discard(recorder.saved.id); now = { at: "idle" }; void tell({ to: "background", do: "done" }); }
      return {};
    case "dismiss": if (now.at === "failed") { now = { at: "idle" }; void tell({ to: "background", do: "done" }); } return {};
  }
});
