import { meetingsApi } from "../src/api/meetings";
import { setServer } from "../src/api/transport";
import { upload } from "../src/api/upload";
import { setWorklet } from "../src/live";
import { message, T } from "../src/prefs";
import { discard, handOver, record, type Recorder, unsaved } from "../src/recorder";
import { answer, type Badge, type Choice, type Reply, type State, tell } from "./messages";
import { savedServer } from "./server";

type Recording = {
  recorder: Recorder;
  name: string;
  warnings: string[];
  heard: () => boolean;
  close: () => void;
};
let now: { at: "idle" } | ({ at: "recording" } & Recording) | Extract<State, { at: "uploading" | "failed" }> =
  { at: "idle" };
/** The record on the server that an upload is still filling. */
let unfinished = "";
const badge = (at: Badge) => tell({ to: "background", do: "badge", at });
const mark = () => {
  if (now.at === "recording")
    return badge(now.warnings.length ? "alert" : now.recorder.paused ? "paused" : "recording");
  return undefined;
};
/** Nothing is going on any more. */
const rest = async (open?: string) => {
  now = { at: "idle" };
  await tell({ to: "background", do: "done", open, unsent: (await unsaved().catch(() => [])).length });
};

/** Chrome silences a tab while it is captured, so the sound is played back here. */
function playBack(tab: MediaStream) {
  const context = new AudioContext(),
    sound = context.createMediaStreamSource(tab),
    meter = context.createAnalyser(),
    samples = new Float32Array(meter.fftSize);
  sound.connect(context.destination);
  sound.connect(meter);
  let any = false;
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(samples);
    any ||= samples.some((v) => Math.abs(v) > 0.0005);
  }, 200);
  return {
    heard: () => any,
    close: () => {
      clearInterval(timer);
      void context.close();
    },
  };
}

async function start(stream: string, { name, language, folder, mic }: Choice): Promise<Reply> {
  if (now.at === "recording" || now.at === "uploading")
    return { problem: T("A recording is already in progress.", "すでに録音中です。") };
  const tab = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: stream } },
    } as unknown as MediaStreamConstraints),
    played = playBack(tab);
  const warnings: string[] = [];
  try {
    const recorder = await record(
      {
        tab: true,
        opened: tab,
        mic,
        name,
        language,
        folder,
        camera: false,
        picture: false,
        screen: false,
        live: false,
      },
      (w) => {
        warnings.push(w);
        void mark();
      },
      () => undefined,
    );
    now = { at: "recording", recorder, name, warnings, ...played };
    // Closing the tab ends the meeting. It may have closed while the microphone was opening.
    const sound = tab.getAudioTracks()[0]!;
    sound.addEventListener("ended", () => void finish());
    await mark();
    if (sound.readyState === "ended") {
      await recorder.stop();
      played.close();
      await discard(recorder.saved.id);
      void rest();
      return {
        problem: T(
          "The tab was closed before the recording started.",
          "録音を開始する前にタブが閉じられました。",
        ),
      };
    }
  } catch (e) {
    tab.getTracks().forEach((t) => t.stop());
    played.close();
    throw e;
  }
  return {};
}

const fail = (e: unknown) => {
  now = { at: "failed", problem: message(e) };
  void badge("alert");
};
async function finish() {
  if (now.at !== "recording") return;
  const { recorder, name, close } = now;
  now = { at: "uploading", name, fraction: 0 };
  try {
    await recorder.stop();
    close();
  } catch (e) {
    return fail(e);
  }
  await send(recorder.saved.id);
}

/** Uploads a stored recording. It stays stored until the server has all of it. */
async function send(id: string) {
  now = { at: "uploading", name: now.at === "uploading" ? now.name : "", fraction: 0 };
  try {
    const saved = (await unsaved()).find((r) => r.id === id),
      server = savedServer();
    if (!saved || !server) return void rest();
    const name = saved.name ?? "";
    let made = "",
      problem: unknown;
    now = { at: "uploading", name, fraction: 0 };
    setServer(server);
    await badge("uploading");
    await handOver(saved, async (file) => {
      try {
        made = await upload(
          file,
          file.name,
          saved.language ?? "ja+en",
          saved.folder ?? null,
          (fraction) => {
            now = { at: "uploading", name, fraction };
          },
          (made) => {
            unfinished = made;
          },
        );
        return true;
      } catch (e) {
        problem = e;
        return false;
      } finally {
        unfinished = "";
      }
    });
    if (made) void rest(`${server}/m/${made}`);
    else if (problem) fail(problem);
    else void rest();
  } catch (e) {
    fail(e);
  }
}

function state(): State {
  if (now.at !== "recording") return now;
  const { recorder: r, name, warnings, heard } = now;
  return {
    at: "recording",
    name,
    seconds: r.seconds(),
    level: r.level(),
    paused: r.paused,
    warnings,
    silent: !heard() && r.seconds() > 15,
  };
}

setWorklet("/pcm.js");
answer("recorder", async (m) => {
  switch (m.do) {
    case "state":
      return state();
    // Otherwise it would stay on the server, never complete. A server that hangs must not hold this up.
    case "giveUp":
      if (unfinished)
        await Promise.race([
          meetingsApi.remove(unfinished).catch(() => undefined),
          new Promise((r) => setTimeout(r, 3000)),
        ]);
      return {};
    case "listen":
      if (now.at === "recording") {
        setServer(savedServer()!);
        await now.recorder.listen();
      }
      return {};
    case "words":
      return now.at === "recording" ? (now.recorder.listener?.read() ?? null) : null;
    case "unsent":
      return (await unsaved()).length;
    case "start":
      return start(m.stream, m.choice).catch((e: unknown) => ({ problem: message(e) }));
    case "send":
      if (now.at === "idle" || now.at === "failed") void send(m.id);
      return {};
    case "finish":
      void finish();
      return {};
    case "pause":
    case "resume":
      if (now.at === "recording") {
        now.recorder[m.do]();
        await mark();
      }
      return {};
    case "discard":
      if (now.at === "recording") {
        const { recorder, close } = now;
        await recorder.stop();
        close();
        await discard(recorder.saved.id);
        void rest();
      }
      return {};
    case "dismiss":
      if (now.at === "failed") void rest();
      return {};
  }
});
