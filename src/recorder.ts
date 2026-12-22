import type { Language } from "../shared/types";
import { T } from "./prefs";

/** Records to IndexedDB as it goes, so a crash or closed tab loses at most a few seconds. */
export type Saved = { id: string; startedAt: number; type: string; language?: Language; folder?: string | null };

const lockName = (id: string) => `openmimi-recording-${id}`;
let opened: Promise<IDBDatabase> | undefined;
const db = () => (opened ??= new Promise((resolve, reject) => {
  const r = indexedDB.open("openmimi", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("recordings", { keyPath: "id" }); r.result.createObjectStore("chunks", { autoIncrement: true }).createIndex("id", "id"); };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
}));
async function tx<T>(mode: IDBTransactionMode, run: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
  const t = (await db()).transaction(["recordings", "chunks"], mode), request = run(t);
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(request?.result as T);
    t.onerror = t.onabort = () => reject(t.error ?? new Error("The browser could not store the recording."));
  });
}

/** Recordings that were never uploaded, leaving out any that another tab is still making. */
export async function unsaved(): Promise<Saved[]> {
  const all = await tx<Saved[]>("readonly", (t) => t.objectStore("recordings").getAll());
  const held = new Set((await navigator.locks.query()).held?.map((l) => l.name));
  return all.filter((r) => !held.has(lockName(r.id)));
}
async function load(r: Saved): Promise<File> {
  const chunks = await tx<{ data: Blob }[]>("readonly", (t) => t.objectStore("chunks").index("id").getAll(r.id));
  const at = new Date(r.startedAt), p = (n: number) => String(n).padStart(2, "0");
  const name = `Recording ${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())} ${p(at.getHours())}.${p(at.getMinutes())}.${r.type.includes("mp4") ? "m4a" : "webm"}`;
  return new File(chunks.map((c) => c.data), name, { type: r.type.split(";")[0] });
}
/** Uploads a stored recording, then deletes it here. Does nothing if another tab is already uploading it. */
export const handOver = (r: Saved, send: (file: File) => Promise<boolean>) =>
  navigator.locks.request(lockName(r.id), { ifAvailable: true }, async (lock) => { if (lock && (await send(await load(r)))) await discard(r.id); });
export const discard = (id: string) => tx<void>("readwrite", (t) => {
  t.objectStore("recordings").delete(id);
  const cursor = t.objectStore("chunks").index("id").openKeyCursor(id);
  cursor.onsuccess = () => { const c = cursor.result; if (c) { t.objectStore("chunks").delete(c.primaryKey); c.continue(); } };
});

export type Recorder = {
  saved: Saved;
  /** Loudness right now, 0 to 1. */
  level(): number;
  /** Seconds recorded, without pauses. */
  seconds(): number;
  readonly paused: boolean;
  pause(): void; resume(): void; stop(): Promise<void>;
};
export const canShareSound = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia) && !/Android|iPhone|iPad/.test(navigator.userAgent);

export type Source = { mic: boolean; tab: boolean; language: Language; folder: string | null };
export async function record(source: Source, onError: (message: string) => void): Promise<Recorder> {
  const streams: MediaStream[] = [], release = () => streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  let context: AudioContext | undefined;
  try {
    // The tab picker needs a fresh click, so it goes first.
    if (source.tab) {
      const tab = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { suppressLocalAudioPlayback: false } as MediaTrackConstraints });
      streams.push(tab);
      if (!tab.getAudioTracks().length) throw new Error(T("The shared tab has no audio. Pick a browser tab and turn on “Also share tab audio”.", "共有した画面に音声がありません。ブラウザのタブを選び、「タブの音声も共有する」をオンにしてください。"));
    }
    if (source.mic) streams.push(await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }));

    context = new AudioContext();
    const out = context.createMediaStreamDestination(), meter = context.createAnalyser();
    for (const s of streams) { const n = context.createMediaStreamSource(new MediaStream(s.getAudioTracks())); n.connect(out); n.connect(meter); }
    const type = ["audio/webm;codecs=opus", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    const media = new MediaRecorder(out.stream, { mimeType: type, audioBitsPerSecond: 64000 });
    const saved: Saved = { id: crypto.randomUUID(), startedAt: Date.now(), type: media.mimeType || type, language: source.language, folder: source.folder };
    await tx("readwrite", (t) => { t.objectStore("recordings").put(saved); });

    let unlock = () => {}, writes: Promise<unknown> = Promise.resolve(), awake: WakeLockSentinel | undefined;
    const released = navigator.locks.request(lockName(saved.id), () => new Promise<void>((r) => { unlock = r; }));
    const stayAwake = () => { if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then((l) => { awake = l; }, () => undefined); };
    stayAwake(); document.addEventListener("visibilitychange", stayAwake);

    let before = 0, since: number | null = performance.now(), failed = false;
    const hold = () => { if (since !== null) { before += performance.now() - since; since = null; } };
    const stopped = new Promise<void>((r) => { media.onstop = () => r(); });
    media.ondataavailable = (e) => {
      if (!e.data.size) return;
      writes = writes.then(() => tx("readwrite", (t) => { t.objectStore("chunks").add({ id: saved.id, data: e.data }); }))
        .catch(() => { if (!failed) onError(T("This browser is out of storage, so the recording is no longer being saved. Stop now and upload what you have.", "ブラウザの空き容量がなくなり、録音を保存できません。今すぐ停止して、ここまでの録音をアップロードしてください。")); failed = true; });
    };
    for (const s of streams) for (const track of s.getAudioTracks()) track.onended = () => {
      if (media.state !== "inactive") onError(s === streams[0] && source.tab ? T("Tab sharing stopped, so the tab’s audio is no longer being recorded.", "タブの共有が停止したため、その音声は録音されていません。") : T("The microphone was disconnected.", "マイクの接続が切れました。"));
    };
    media.start(5000);
    const samples = new Float32Array(meter.fftSize), ctx = context;
    return {
      saved,
      level: () => { meter.getFloatTimeDomainData(samples); let sum = 0; for (const v of samples) sum += v * v; return Math.min(1, Math.sqrt(sum / samples.length) * 5); },
      seconds: () => (before + (since === null ? 0 : performance.now() - since)) / 1000,
      get paused() { return media.state === "paused"; },
      pause: () => { media.pause(); hold(); },
      resume: () => { media.resume(); since = performance.now(); },
      stop: async () => {
        hold(); document.removeEventListener("visibilitychange", stayAwake);
        if (media.state !== "inactive") { media.stop(); await stopped; }
        await writes; release(); void ctx.close(); void awake?.release(); unlock(); await released;
      },
    };
  } catch (e) {
    release(); void context?.close();
    if (e instanceof DOMException && e.name === "NotAllowedError") throw new Error(T("The browser was not allowed to record. Allow the microphone or tab sharing and try again.", "録音が許可されていません。マイクまたはタブの共有を許可して、もう一度お試しください。"));
    if (e instanceof DOMException && e.name === "NotFoundError") throw new Error(T("No microphone was found.", "マイクが見つかりません。"));
    throw e;
  }
}
