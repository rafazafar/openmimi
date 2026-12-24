import type { Language } from "../shared/meetings";
import { canCombine, corner } from "./corner";
import { type Listener, listen } from "./live";
export { canCombine };
import { T } from "./prefs";

/** Records to IndexedDB as it goes, so a crash or closed tab loses at most a few seconds. */
export type Saved = {
  id: string;
  startedAt: number;
  type: string;
  language?: Language;
  folder?: string | null;
  /** The calendar event it is of. */ event?: { id: string; title: string };
  /** What to call the file. Missing: the time it was made. */ name?: string;
};

const lockName = (id: string) => `openmimi-recording-${id}`;
let opened: Promise<IDBDatabase> | undefined;
const db = () =>
  (opened ??= new Promise((resolve, reject) => {
    const r = indexedDB.open("openmimi", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("recordings", { keyPath: "id" });
      r.result.createObjectStore("chunks", { autoIncrement: true }).createIndex("id", "id");
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
async function tx<T>(mode: IDBTransactionMode, run: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
  const t = (await db()).transaction(["recordings", "chunks"], mode),
    request = run(t);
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
  const chunks = await tx<{ data: Blob }[]>("readonly", (t) =>
    t.objectStore("chunks").index("id").getAll(r.id),
  );
  const at = new Date(r.startedAt),
    p = (n: number) => String(n).padStart(2, "0");
  // The server takes 300 characters, and an event's title can be longer.
  const name = `${r.name?.slice(0, 200) || `Recording ${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())} ${p(at.getHours())}.${p(at.getMinutes())}`}.${r.type.includes("mp4") ? (r.type.startsWith("video/") ? "mp4" : "m4a") : "webm"}`;
  return new File(
    chunks.map((c) => c.data),
    name,
    { type: r.type.split(";")[0] },
  );
}
/** Uploads a stored recording, then deletes it here. Does nothing if another tab is already uploading it. */
export const handOver = (r: Saved, send: (file: File) => Promise<boolean>) =>
  navigator.locks.request(lockName(r.id), { ifAvailable: true }, async (lock) => {
    if (lock && (await send(await load(r)))) await discard(r.id);
  });
export const discard = (id: string) =>
  tx<void>("readwrite", (t) => {
    t.objectStore("recordings").delete(id);
    const cursor = t.objectStore("chunks").index("id").openKeyCursor(id);
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (c) {
        t.objectStore("chunks").delete(c.primaryKey);
        c.continue();
      }
    };
  });

export type Recorder = {
  saved: Saved;
  /** Loudness right now, 0 to 1. */
  level(): number;
  /** Seconds recorded, without pauses. */
  seconds(): number;
  readonly paused: boolean;
  /** What is being filmed. null: sound only. */
  picture: MediaStream | null;
  /** Starts showing the words as they are spoken, or returns what already does. */
  listen(): Promise<Listener>;
  readonly listener: Listener | null;
  pause(): void;
  resume(): void;
  stop(): Promise<void>;
};
// iPadOS can identify itself as a Mac.
export const mobile =
  typeof navigator !== "undefined" &&
  (/Android|iPhone|iPad|Mobile/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
export const canShareSound =
  typeof navigator !== "undefined" &&
  Boolean(navigator.mediaDevices?.getDisplayMedia) &&
  !/Android|iPhone|iPad/.test(navigator.userAgent);

export type Source = {
  mic: boolean;
  /** Which microphone and camera. Missing: the usual one. */ micId?: string;
  cameraId?: string;
  tab: boolean;
  /** A tab that is captured already, so nobody is asked to pick one. */ opened?: MediaStream;
  name?: string;
  /** Films the camera: alone, or in a corner of what is shared. */ camera: boolean;
  /** Waits a moment once everything is allowed, such as for a countdown. */ ready?: () => Promise<void>;
  /** Records the picture of what is shared too. */ picture: boolean;
  /** The recording is about the screen, so it ends when sharing does. */ screen: boolean;
  live: boolean;
  language: Language;
  folder: string | null;
  event?: Saved["event"];
};
export async function record(
  source: Source,
  onError: (message: string) => void,
  onEnd: () => void,
): Promise<Recorder> {
  const streams: MediaStream[] = [],
    release = () => streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  let context: AudioContext | undefined;
  try {
    // The tab picker needs a fresh click, so it goes first.
    if (source.tab) {
      const tab =
        source.opened ??
        (await navigator.mediaDevices.getDisplayMedia({
          video: source.picture
            ? { frameRate: { ideal: 15, max: 30 }, width: { max: 1920 }, height: { max: 1200 } }
            : true,
          audio: { suppressLocalAudioPlayback: false } as MediaTrackConstraints,
        }));
      streams.push(tab);
      const quiet = !tab.getAudioTracks().length;
      if (quiet && source.screen && !source.mic)
        throw new Error(
          T(
            "Nothing would be heard. Turn on the microphone, or share a browser tab with its audio.",
            "音声がありません。マイクをオンにするか、ブラウザのタブを音声つきで共有してください。",
          ),
        );
      if (quiet && !source.screen)
        throw new Error(
          T(
            "The shared tab has no audio. Pick a browser tab and turn on “Also share tab audio”.",
            "共有した画面に音声がありません。ブラウザのタブを選び、「タブの音声も共有する」をオンにしてください。",
          ),
        );
    }
    if (source.mic)
      streams.push(
        await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(source.micId ? { deviceId: { exact: source.micId } } : {}),
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        }),
      );
    const face = source.camera
      ? await navigator.mediaDevices.getUserMedia({
          video: {
            ...(source.cameraId ? { deviceId: { exact: source.cameraId } } : {}),
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 24, max: 30 },
          },
        })
      : null;
    if (face) streams.push(face);
    if (!streams.some((s) => s.getAudioTracks().length))
      throw new Error(
        T("Nothing would be heard. Choose a microphone.", "音声がありません。マイクを選択してください。"),
      );
    await source.ready?.();

    context = new AudioContext();
    const out = context.createMediaStreamDestination(),
      meter = context.createAnalyser();
    for (const s of streams) {
      if (!s.getAudioTracks().length) continue;
      const n = context.createMediaStreamSource(new MediaStream(s.getAudioTracks()));
      n.connect(out);
      n.connect(meter);
    }
    const shown = source.tab && source.picture ? streams[0]!.getVideoTracks() : [],
      filmed = face
        ? shown.length
          ? [corner(shown[0]!, face.getVideoTracks()[0]!)]
          : face.getVideoTracks()
        : shown;
    const type =
      (filmed.length
        ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]
        : ["audio/webm;codecs=opus", "audio/mp4"]
      ).find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    // About 700 MB an hour with picture, which is plenty for slides and faces.
    const media = new MediaRecorder(
      filmed.length ? new MediaStream([...filmed, ...out.stream.getAudioTracks()]) : out.stream,
      {
        mimeType: type,
        audioBitsPerSecond: 64000,
        ...(filmed.length ? { videoBitsPerSecond: 1_500_000 } : {}),
      },
    );
    const saved: Saved = {
      id: crypto.randomUUID(),
      startedAt: Date.now(),
      type: media.mimeType || type,
      language: source.language,
      folder: source.folder,
      event: source.event,
      name: source.name ?? source.event?.title,
    };
    await tx("readwrite", (t) => {
      t.objectStore("recordings").put(saved);
    });

    let unlock = () => {},
      writes: Promise<unknown> = Promise.resolve(),
      awake: WakeLockSentinel | undefined;
    const released = navigator.locks.request(
      lockName(saved.id),
      () =>
        new Promise<void>((r) => {
          unlock = r;
        }),
    );
    const stayAwake = () => {
      if (document.visibilityState === "visible")
        navigator.wakeLock?.request("screen").then(
          (l) => {
            awake = l;
          },
          () => undefined,
        );
    };
    stayAwake();
    document.addEventListener("visibilitychange", stayAwake);

    let before = 0,
      since: number | null = performance.now(),
      failed = false;
    const hold = () => {
      if (since !== null) {
        before += performance.now() - since;
        since = null;
      }
    };
    const stopped = new Promise<void>((r) => {
      media.onstop = () => r();
    });
    media.ondataavailable = (e) => {
      if (!e.data.size) return;
      writes = writes
        .then(() =>
          tx("readwrite", (t) => {
            t.objectStore("chunks").add({ id: saved.id, data: e.data });
          }),
        )
        .catch(() => {
          if (!failed)
            onError(
              T(
                "This browser is out of storage, so the recording is no longer being saved. Stop now and upload what you have.",
                "ブラウザの空き容量がなくなり、録音を保存できません。今すぐ停止して、ここまでの録音をアップロードしてください。",
              ),
            );
          failed = true;
        });
    };
    for (const s of streams)
      for (const track of s.getAudioTracks())
        track.onended = () => {
          if (media.state !== "inactive" && !(source.screen && s === streams[0]))
            onError(
              s === streams[0] && source.tab
                ? T(
                    "Tab sharing stopped, so the tab’s audio is no longer being recorded.",
                    "タブの共有が停止したため、その音声は録音されていません。",
                  )
                : T("The microphone was disconnected.", "マイクの接続が切れました。"),
            );
        };
    let stopping = false,
      listener: Promise<Listener> | null = null,
      ready: Listener | null = null;
    // The browser's own "Stop sharing" button ends a screen recording.
    if (source.screen)
      for (const t of shown)
        t.onended = () => {
          if (!stopping) onEnd();
        };
    for (const t of face?.getVideoTracks() ?? [])
      t.onended = () => {
        if (!stopping && media.state !== "inactive")
          onError(T("The camera was disconnected.", "カメラの接続が切れました。"));
      };
    media.start(5000);
    const samples = new Float32Array(meter.fftSize),
      ctx = context;
    const seconds = () => (before + (since === null ? 0 : performance.now() - since)) / 1000;
    const start = () =>
      (listener ??= listen(ctx, ctx.createMediaStreamSource(out.stream), source.language, seconds).then(
        (l) => {
          if (media.state === "paused") l.pause();
          return (ready = l);
        },
        (e) => {
          listener = null;
          throw e;
        },
      ));
    if (source.live)
      start().catch(() =>
        onError(
          T(
            "The live transcript could not start. The recording itself is fine.",
            "リアルタイム文字起こしを開始できませんでした。録音は続いています。",
          ),
        ),
      );
    return {
      saved,
      picture: filmed.length ? new MediaStream(filmed) : null,
      listen: start,
      get listener() {
        return ready;
      },
      level: () => {
        meter.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const v of samples) sum += v * v;
        return Math.min(1, Math.sqrt(sum / samples.length) * 5);
      },
      seconds,
      get paused() {
        return media.state === "paused";
      },
      pause: () => {
        media.pause();
        hold();
        ready?.pause();
      },
      resume: () => {
        media.resume();
        since = performance.now();
        ready?.resume();
      },
      stop: async () => {
        stopping = true;
        hold();
        ready?.stop();
        document.removeEventListener("visibilitychange", stayAwake);
        if (media.state !== "inactive") {
          media.stop();
          await stopped;
        }
        await writes;
        release();
        filmed.forEach((t) => t.stop());
        void ctx.close();
        void awake?.release();
        unlock();
        await released;
      },
    };
  } catch (e) {
    release();
    void context?.close();
    if (e instanceof DOMException && e.name === "NotAllowedError")
      throw new Error(
        T(
          "The browser was not allowed to record. Allow the microphone, camera or screen sharing and try again.",
          "録音が許可されていません。マイク、カメラ、画面の共有を許可して、もう一度お試しください。",
        ),
      );
    if (e instanceof DOMException && e.name === "NotFoundError")
      throw new Error(
        source.camera
          ? T("No microphone or camera was found.", "マイクまたはカメラが見つかりません。")
          : T("No microphone was found.", "マイクが見つかりません。"),
      );
    throw e;
  }
}
