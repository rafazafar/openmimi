import { meetLink } from "../shared/runner";
import { sendRecorder, useMeetStatus } from "./Runners";
import { speechCapabilities } from "../shared/speech";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { readLink } from "../shared/links";
import { clock } from "../shared/transcript";
import { type Folder, folderPath } from "../shared/library";
import { type Language, LANGUAGES } from "../shared/meetings";
import { MAX_SIZE } from "../shared/uploads";
import { meetingsApi } from "./api/meetings";
import { noProject, message, size, spokenName, T, usePrefs } from "./prefs";
import { canCombine, canShareSound, mobile, type Recorder } from "./recorder";
import { RecorderPromo } from "./recorders/RecorderPromo";
import { type Place, useApp } from "./store";
import { Confirm } from "./Confirm";
import { Dialog, go, Icon, type IconName, Select } from "./ui";

export const languageChoices = () =>
  (Object.keys(LANGUAGES) as Language[]).map((l) => [l, spokenName(l)] as const);
/** Folders in tree order, each with how deep it sits. */
export function inOrder(
  folders: Folder[],
  parent: string | null = null,
  depth = 0,
): { f: Folder; depth: number }[] {
  return folders
    .filter((f) => f.parentId === parent)
    .flatMap((f) => [{ f, depth }, ...inOrder(folders, f.id, depth + 1)]);
}
function Where({ place, onChange }: { place: Place; onChange: (p: Place) => void }) {
  const { folders } = useApp();
  return (
    <div className="pair">
      <label className="field">
        <span>{T("Spoken language", "話されている言語")}</span>
        <Select
          value={place.language}
          options={languageChoices()}
          onChange={(language) => onChange({ ...place, language })}
        />
      </label>
      <label className="field">
        <span>{T("Save to", "保存先")}</span>
        <Select
          value={place.folder ?? ""}
          options={[
            ["", noProject()],
            ...inOrder(folders ?? []).map(
              ({ f }) =>
                [
                  f.id,
                  folderPath(folders!, f.id)
                    .map((x) => x.name)
                    .join(" / "),
                ] as const,
            ),
          ]}
          onChange={(id) => onChange({ ...place, folder: id || null })}
        />
      </label>
    </div>
  );
}

type Sound = "mic" | "both" | "tab";
/** `event` is the calendar event being recorded, whose title the record takes. */
export function RecordDialog({
  folder = null,
  sound = "mic",
  event,
}: {
  folder?: string | null;
  sound?: Sound;
  event?: Place["event"];
}) {
  const { show, start, session } = useApp(),
    { spoken } = usePrefs(),
    [picture, setPicture] = useState(session.workspace?.recordVideo ?? false);
  const [place, setPlace] = useState<Place>({ language: spoken, folder }),
    [from, setFrom] = useState<Sound>(sound),
    [starting, setStarting] = useState(false),
    [problem, setProblem] = useState("");
  const ways: [Sound, string, string][] = [
    ["mic", T("Microphone", "マイク"), T("For a meeting in the room", "対面の会議に")],
    ...(canShareSound
      ? ([
          [
            "both",
            T("Microphone and browser tab", "マイクとブラウザのタブ"),
            T("For an online call", "オンライン会議に"),
          ],
          [
            "tab",
            T("Browser tab only", "ブラウザのタブのみ"),
            T("For a webinar or video", "ウェビナーや動画に"),
          ],
        ] as [Sound, string, string][])
      : []),
  ];
  return (
    <Dialog
      title={sound === "mic" ? T("Instant record", "すぐに録音") : T("Record tab audio", "タブの音声を録音")}
      onClose={() => {
        if (!starting) show(null);
      }}
      onSubmit={async () => {
        setStarting(true);
        setProblem("");
        const bad = await start({
          mic: from !== "tab",
          tab: from !== "mic",
          picture: picture && from !== "mic",
          camera: false,
          screen: false,
          live:
            (session.liveSpeech ?? speechCapabilities[session.speech].live) &&
            (session.me?.settings.live ?? false),
          ...place,
          event,
        });
        if (bad) {
          setProblem(bad);
          setStarting(false);
        } else show(null);
      }}
      actions={
        <>
          <button type="button" className="button" disabled={starting} onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={starting}>
            {T("Start recording", "録音を開始")}
          </button>
        </>
      }
    >
      {event && (
        <p className="for-event">
          <Icon n="calendar" />
          {event.title}
        </p>
      )}
      <fieldset className="ways" disabled={starting}>
        <legend>{T("Audio source", "録音する音声")}</legend>
        {ways.map(([k, title, hint]) => (
          <label key={k}>
            <input type="radio" name="sound" checked={from === k} onChange={() => setFrom(k)} />
            <span>
              {title}
              <small>{hint}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {from !== "mic" && (
        <p className="hint">
          {T(
            "Next, choose the tab with the call and turn on “Also share tab audio”. Wear headphones so voices are not recorded twice.",
            "次の画面で会議のタブを選び、「タブの音声も共有する」をオンにしてください。声が二重に録音されないよう、イヤホンをお使いください。",
          )}
        </p>
      )}
      {from !== "mic" && (
        <label className="check">
          <input
            type="checkbox"
            checked={picture}
            disabled={starting}
            onChange={(e) => setPicture(e.target.checked)}
          />
          <span>
            {T("Record video too", "映像も録画する")}
            <small>
              {T(
                "Films the tab you choose. Takes about 700 MB an hour.",
                "選んだタブの映像を保存します。1時間あたり約700 MBです。",
              )}
            </small>
          </span>
        </label>
      )}
      <Where place={place} onChange={setPlace} />
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      <p className="hint">
        {T(
          "Tell everyone in the meeting that you are recording. The transcript appears after you finish.",
          "録音することを参加者全員に伝えてください。文字起こしは録音の終了後に表示されます。",
        )}
      </p>
      {!starting && <RecorderPromo onOpen={() => show(null)} />}
    </Dialog>
  );
}

type Film = "screen" | "camera" | "both";
/** What each way of filming looks like, drawn small. */
const FilmArt = ({ film }: { film: Film }) => (
  <svg viewBox="0 0 120 64" aria-hidden="true">
    {film === "camera" ? (
      <>
        <circle className="face" cx="60" cy="26" r="11" />
        <path className="face" d="M36 64c1-15 10-21 24-21s23 6 24 21z" />
      </>
    ) : (
      <>
        <g className="dots">
          <circle cx="11" cy="10" r="2" />
          <circle cx="18" cy="10" r="2" />
          <circle cx="25" cy="10" r="2" />
        </g>
        <path className="text" d="M11 23h34M53 23h40M11 33h22M41 33h60M11 43h48M11 53h28" />
        {film === "both" && (
          <>
            <circle className="ring" cx="98" cy="45" r="13" />
            <circle className="face" cx="98" cy="41" r="4" />
            <path
              className="face"
              d="M89.500 53.500c.4-5 3.500-7 8.500-7s8.100 2 8.500 7a13 13 0 0 1-17 0z"
            />
          </>
        )}
      </>
    )}
  </svg>
);
const DEFAULT = "",
  NONE = "none";
/** Microphones and cameras by name. Browsers only tell the names once access has been given, so until then there is just the usual one. */
function useDevices() {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const d = navigator.mediaDevices,
      look = () =>
        void d.enumerateDevices().then(
          (l) =>
            setList(l.filter((x) => x.label && x.deviceId !== "default" && x.deviceId !== "communications")),
          () => undefined,
        );
    look();
    d.addEventListener("devicechange", look);
    return () => d.removeEventListener("devicechange", look);
  }, []);
  return (kind: MediaDeviceKind) =>
    list.filter((x) => x.kind === kind).map((x) => [x.deviceId, x.label] as const);
}
/** Films the screen, the camera, or both, with or without a voice over it. */
export function ScreenDialog({ folder = null }: { folder?: string | null }) {
  const { show, start, session } = useApp(),
    { spoken } = usePrefs(),
    devices = useDevices(),
    [place, setPlace] = useState<Place>({ language: spoken, folder }),
    [film, setFilm] = useState<Film>("screen"),
    [mic, setMic] = useState(DEFAULT),
    [camera, setCamera] = useState(DEFAULT),
    [slow, setSlow] = useState(true);
  const [starting, setStarting] = useState(false),
    [left, setLeft] = useState(0),
    [problem, setProblem] = useState(""),
    shares = film !== "camera";
  const films: [Film, string][] = [
      ["screen", T("Screen only", "画面のみ")],
      ["camera", T("Camera only", "カメラのみ")],
      ["both", T("Screen and camera", "画面とカメラ")],
    ],
    usual = T("Default", "既定");
  const count = async () => {
    for (let n = 3; n > 0; n--) {
      setLeft(n);
      await new Promise((r) => setTimeout(r, 1000));
    }
    setLeft(0);
  };
  const run = async () => {
    setStarting(true);
    setProblem("");
    const bad = await start({
      mic: mic !== NONE,
      micId: mic || undefined,
      camera: film !== "screen",
      cameraId: camera || undefined,
      tab: shares,
      picture: true,
      screen: shares,
      live:
        (session.liveSpeech ?? speechCapabilities[session.speech].live) &&
        (session.me?.settings.live ?? false),
      ready: slow ? count : undefined,
      ...place,
    });
    if (bad) {
      setProblem(bad);
      setLeft(0);
      setStarting(false);
    } else show(null);
  };
  return (
    <Dialog
      title={T("Record screen", "画面を録画")}
      wide
      onClose={() => {
        if (!starting) show(null);
      }}
      onSubmit={() => void run()}
      actions={
        <>
          <button type="button" className="button" disabled={starting} onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={starting}>
            {starting && !left && <span className="spin" aria-hidden="true" />}
            {T("Start recording", "録画を開始")}
          </button>
        </>
      }
    >
      <fieldset className="films" disabled={starting}>
        <legend className="sr">{T("What to film", "録画する内容")}</legend>
        {films.map(([k, name]) => {
          const off = k === "both" && !canCombine;
          return (
            <label
              key={k}
              className={off ? "off" : ""}
              title={
                off
                  ? T(
                      "Use Chrome or Edge to record both",
                      "両方の録画には Chrome または Edge をお使いください",
                    )
                  : undefined
              }
            >
              <input
                type="radio"
                name="film"
                className="sr"
                checked={film === k}
                disabled={off}
                onChange={() => setFilm(k)}
              />
              <FilmArt film={k} />
              <span>{name}</span>
            </label>
          );
        })}
      </fieldset>
      <div className="pair">
        <label className="field">
          <span>{T("Microphone", "マイク")}</span>
          <Select
            value={mic}
            disabled={starting}
            options={[
              [DEFAULT, usual],
              ...devices("audioinput"),
              ...(shares ? [[NONE, T("Do not record", "録音しない")] as const] : []),
            ]}
            onChange={setMic}
          />
        </label>
        <label className="field">
          <span>{T("Camera", "カメラ")}</span>
          <Select
            value={film === "screen" ? NONE : camera}
            disabled={starting || film === "screen"}
            options={
              film === "screen"
                ? [[NONE, T("Not used", "使用しない")]]
                : [[DEFAULT, usual], ...devices("videoinput")]
            }
            onChange={setCamera}
          />
        </label>
      </div>
      <Where place={place} onChange={setPlace} />
      <label className="inline-check">
        <input
          type="checkbox"
          checked={slow}
          disabled={starting}
          onChange={(e) => setSlow(e.target.checked)}
        />
        {T("3-second countdown before recording", "録画開始前に3秒カウントダウン")}
      </label>
      <p className="hint">
        {shares
          ? T(
              "Next, choose a tab, a window or the whole screen, and turn on audio sharing there to record its sound. The recording ends when you stop sharing. Takes about 700 MB an hour.",
              "次の画面で、タブ、ウィンドウ、または画面全体を選びます。音声も録音するには、音声の共有をオンにしてください。共有を停止すると録画も終了します。1時間あたり約700 MBです。",
            )
          : T(
              "Takes about 700 MB an hour. The transcript appears after you finish.",
              "1時間あたり約700 MBです。文字起こしは録画の終了後に表示されます。",
            )}
      </p>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {left > 0 && (
        <div className="countdown" role="timer" aria-live="assertive">
          <b key={left}>{left}</b>
        </div>
      )}
    </Dialog>
  );
}

const botLabel = () => T("Send meeting bot", "会議にボットを送る");

export function RetryMeet({
  url,
  folder,
  language,
}: {
  url: string;
  folder: string | null;
  language: Language;
}) {
  const { attempt, show } = useApp(),
    runner = useMeetStatus(),
    [busy, setBusy] = useState(false);
  return (
    <>
      <button
        type="button"
        className="button primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            if (!runner.available) return go("/settings/runners");
            await attempt(async () => {
              const id = await sendRecorder(url, { folder, language });
              go(`/m/${id}`);
            });
          } finally {
            setBusy(false);
          }
        }}
      >
        {runner.hint ?? T("Rejoin", "再参加")}
      </button>
      <button
        type="button"
        className="button"
        disabled={busy}
        onClick={() => show(<LinkDialog bot folder={folder} initial={{ url, language }} />)}
      >
        {T("Change meeting link", "会議のリンクを変更")}
      </button>
    </>
  );
}

export function LinkDialog({
  folder = null,
  bot = false,
  initial,
}: {
  folder?: string | null;
  bot?: boolean;
  initial?: { url: string; language: Language };
}) {
  const { show, changed, session } = useApp(),
    { spoken } = usePrefs(),
    videos = speechCapabilities[session.speech].videoLinks,
    [place, setPlace] = useState<Place>({ language: initial?.language ?? spoken, folder }),
    [url, setUrl] = useState(initial?.url ?? ""),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState(""),
    meet = meetLink(url),
    link = bot || meet ? null : readLink(url),
    valid = bot ? !!meet : !!link;
  const what =
    link &&
    {
      youtube: T("YouTube video", "YouTube の動画"),
      tiktok: T("TikTok video", "TikTok の動画"),
      file: T(
        `File or page on ${new URL(link.url).hostname}`,
        `${new URL(link.url).hostname} のファイルまたはページ`,
      ),
    }[link.kind];
  return (
    <Dialog
      title={bot ? botLabel() : T("Transcribe from URL", "URLから文字起こし")}
      wide
      onClose={() => {
        if (!busy) show(null);
      }}
      onSubmit={async () => {
        if (!valid || busy) return;
        setBusy(true);
        setProblem("");
        try {
          const id =
            bot && meet
              ? await sendRecorder(meet, place)
              : await meetingsApi.fromLink(url, place.language, place.folder);
          show(null);
          changed();
          go(`/m/${id}`);
        } catch (e) {
          setProblem(message(e));
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!valid || busy}>
            {busy && <span className="spin" aria-hidden="true" />}
            {bot ? botLabel() : T("Start transcription", "文字起こしを開始")}
          </button>
        </>
      }
    >
      <label className="field">
        <span>
          {bot
            ? T("Google Meet link", "Google Meet のリンク")
            : T("Video or audio link", "動画または音声のリンク")}
        </span>
        <textarea
          className="url-box"
          autoFocus
          rows={3}
          maxLength={2000}
          value={url}
          placeholder={
            bot
              ? "https://meet.google.com/abc-defg-hij"
              : videos
                ? T(
                    "Paste a URL here (YouTube, TikTok, Dropbox, Google Drive or a file)",
                    "URLを貼り付けてください（YouTube、TikTok、Dropbox、Google ドライブ、ファイル）",
                  )
                : T(
                    "Paste a URL here (Dropbox, Google Drive or a file)",
                    "URLを貼り付けてください（Dropbox、Google ドライブ、ファイル）",
                  )
          }
          onChange={(e) => {
            setUrl(e.target.value.replace(/\n/g, ""));
            setProblem("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form!.requestSubmit();
            }
          }}
        />
      </label>
      <p className={url.trim() && !valid ? "problem small-text" : "hint"}>
        {bot
          ? url.trim() && !meet
            ? T("Enter a Google Meet link.", "Google Meet のリンクを入力してください。")
            : T(
                "OpenMimi joins as a guest. The host must admit it. Recording starts after the bot posts a notice in chat.",
                "OpenMimi はゲストとして参加します。主催者が参加を承認すると、ボットがチャットで通知してから録音を開始します。",
              )
          : meet
            ? T(
                "For Google Meet, select “Send meeting bot”.",
                "Google Meet では「会議にボットを送る」を選択してください。",
              )
            : url.trim()
              ? (what ?? T("This is not a complete link.", "正しいリンクではありません。"))
              : T(
                  "Anyone must be able to open the link without signing in.",
                  "サインインなしで誰でも開けるリンクが必要です。",
                )}
      </p>
      <Where place={place} onChange={setPlace} />
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      <p className="hint">
        {bot
          ? T(
              "Get permission from all participants before recording.",
              "録音前に参加者全員の同意を得てください。",
            )
          : T(
              "Only transcribe content you have the right to use.",
              "使用する権利のあるコンテンツのみを文字起こししてください。",
            )}
      </p>
    </Dialog>
  );
}

export function UploadDialog({
  file: first = null,
  folder = null,
}: {
  file?: File | null;
  folder?: string | null;
}) {
  const { show, send } = useApp(),
    { spoken } = usePrefs(),
    [file, setFile] = useState(first),
    [place, setPlace] = useState<Place>({ language: spoken, folder }),
    [over, setOver] = useState(false);
  const problem =
    file &&
    (file.size > MAX_SIZE
      ? T("This file is larger than 4 GB.", "ファイルが4 GBを超えています。")
      : !file.size
        ? T("This file is empty.", "ファイルが空です。")
        : "");
  return (
    <Dialog
      title={T("Upload & transcribe", "アップロードして文字起こし")}
      wide
      onClose={() => show(null)}
      onSubmit={() => {
        if (file && !problem) {
          show(null);
          void send(file, place);
        }
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!file || Boolean(problem)}>
            {T("Transcribe", "文字起こしを開始")}
          </button>
        </>
      }
    >
      <label
        className={`dropzone ${over ? "over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) setFile(f);
        }}
      >
        <Icon n="cloud" size={34} />
        {file ? (
          <>
            <b>{file.name}</b>
            <small>{size(file.size)}</small>
            <span className="link">{T("Choose another file", "別のファイルを選ぶ")}</span>
          </>
        ) : (
          <>
            <span>
              {T("Drag & drop a file here or ", "ファイルをここにドロップ、または")}
              <span className="link">{T("Browse", "ファイルを選択")}</span>
            </span>
            <small>{T("Audio or video, up to 4 GB", "音声または動画、4 GBまで")}</small>
          </>
        )}
        <input
          type="file"
          accept="audio/*,video/*,.m4a,.opus,.flac"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) setFile(f);
          }}
        />
      </label>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      <Where place={place} onChange={setPlace} />
    </Dialog>
  );
}

type Way = {
  hint?: string;
  label: string;
  icon: IconName;
  id: "mic" | "upload" | "bot" | "tab" | "url" | "screen";
  run?: () => void;
  why?: string;
};

/** Home and the New Recording menu share the same actions. */
export function useWays(folder: string | null = null) {
  const runner = useMeetStatus(),
    { show, busy } = useApp(),
    run = (dialog: React.ReactNode) => (busy ? undefined : () => show(dialog)),
    why = busy
      ? T("Finish the recording or upload first", "録音またはアップロードの完了後に使えます")
      : undefined;
  // Keep the browser support hints on desktop, and keep temporary busy states on all devices.
  const showSharing = canShareSound || !mobile;
  const ways: Way[] = [
    {
      id: "mic",
      icon: "mic",
      label: T("Instant record", "すぐに録音"),
      why,
      run: run(<RecordDialog folder={folder} />),
    },
    {
      id: "upload",
      icon: "fileUp",
      label: mobile
        ? T("Upload file", "アップロード")
        : T("Upload & transcribe", "アップロードして文字起こし"),
      why,
      run: run(<UploadDialog folder={folder} />),
    },
    {
      id: "bot",
      icon: "bot",
      label: botLabel(),
      hint: runner.hint,
      run: async () =>
        (await runner.canSend()) ? show(<LinkDialog folder={folder} bot />) : go("/settings/runners"),
    },
  ];
  if (showSharing)
    ways.push({
      id: "tab",
      icon: "wave",
      label: T("Record tab audio", "タブの音声を録音"),
      why: canShareSound
        ? why
        : T("This browser cannot record a tab", "このブラウザではタブの音声を録音できません"),
      run: canShareSound ? run(<RecordDialog folder={folder} sound="both" />) : undefined,
    });
  ways.push({
    id: "url",
    icon: "play2",
    label: mobile ? T("Transcribe URL", "URLを指定") : T("Transcribe from URL", "URLから文字起こし"),
    run: () => show(<LinkDialog folder={folder} />),
  });
  if (showSharing)
    ways.push({
      id: "screen",
      icon: "screen",
      label: T("Record screen", "画面を録画"),
      why: canShareSound
        ? why
        : T("This browser cannot record the screen", "このブラウザでは画面を録画できません"),
      run: canShareSound ? run(<ScreenDialog folder={folder} />) : undefined,
    });
  return ways;
}

export function RecordingPage({ recorder }: { recorder: Recorder }) {
  const { finish, show, say, warnings, session } = useApp(),
    [seconds, setSeconds] = useState(() => recorder.seconds()),
    [paused, setPaused] = useState(recorder.paused),
    [ending, setEnding] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    levels = useRef<number[]>([]);
  useEffect(() => {
    const t = setInterval(() => {
      setSeconds(recorder.seconds());
      if (!paused) levels.current.push(recorder.level());
      const el = canvas.current;
      if (!el) return;
      const g = el.getContext("2d")!,
        dpr = devicePixelRatio,
        w = el.clientWidth,
        h = el.clientHeight,
        step = 5,
        fit = Math.floor(w / step);
      levels.current = levels.current.slice(-fit);
      if (el.width !== w * dpr) {
        el.width = w * dpr;
        el.height = h * dpr;
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = getComputedStyle(el).color;
      levels.current.forEach((v, i) => {
        const bar = Math.max(2, v * h);
        g.fillRect(w - (levels.current.length - i) * step, (h - bar) / 2, 3, bar);
      });
    }, 100);
    return () => clearInterval(t);
  }, [recorder, paused]);
  const live = useSyncExternalStore(
      (f) => recorder.listener?.subscribe(f) ?? (() => undefined),
      () => recorder.listener?.read() ?? null,
    ),
    [opening, setOpening] = useState(false),
    video = useRef<HTMLVideoElement>(null),
    feed = useRef<HTMLDivElement>(null),
    stuck = useRef(true);
  useEffect(() => {
    if (video.current) video.current.srcObject = recorder.picture;
  }, [recorder]);
  useEffect(() => {
    if (stuck.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [live]);
  const listen = async () => {
    setOpening(true);
    try {
      await recorder.listen();
    } catch {
      say(T("The live transcript could not start.", "リアルタイム文字起こしを開始できませんでした。"), true);
    }
    setOpening(false);
  };
  const end = async (keep: boolean) => {
    setEnding(true);
    await finish(keep);
  };
  return (
    <section className={`card recording ${live ? "with-live" : ""}`}>
      <h1>{paused ? T("Paused", "一時停止中") : T("Recording", "録音中")}</h1>
      <p className="timer" role="timer">
        {clock(seconds)}
      </p>
      {warnings.map((w) => (
        <p key={w} role="alert" className="notice bad">
          <Icon n="alert" />
          {w}
        </p>
      ))}
      {recorder.picture && (
        <video
          ref={video}
          className="preview"
          muted
          autoPlay
          playsInline
          aria-label={T("What is being recorded", "録画中の画面")}
        />
      )}
      <canvas ref={canvas} aria-hidden="true" className={paused ? "paused" : ""} />
      {live && (
        <div
          className="live-feed"
          role="log"
          aria-label={T("Live transcript", "リアルタイム文字起こし")}
          ref={feed}
          onScroll={(e) => {
            const b = e.currentTarget;
            stuck.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40;
          }}
        >
          {live.lines.map((l, i) => (
            <p key={i}>
              <time>{clock(l.at)}</time>
              <span>{l.text}</span>
            </p>
          ))}
          {live.partial && (
            <p className="partial">
              <time>{clock(seconds)}</time>
              <span>{live.partial}</span>
            </p>
          )}
          {live.state === "failed" ? (
            <p className="problem" role="alert">
              {T(
                `The live transcript stopped. ${live.problem} The recording continues and is transcribed in full afterwards.`,
                `リアルタイム文字起こしが停止しました。${live.problem} 録音は続いており、終了後にすべて文字起こしされます。`,
              )}
            </p>
          ) : live.state === "connecting" ? (
            <p className="hint">
              <span className="spin" aria-hidden="true" />
              {T("Connecting…", "接続しています…")}
            </p>
          ) : (
            !live.lines.length &&
            !live.partial &&
            live.state === "on" && (
              <p className="hint">
                {T(
                  "Listening. Words appear here as people speak.",
                  "聞き取り中です。話した内容がここに表示されます。",
                )}
              </p>
            )
          )}
        </div>
      )}
      <div className="row">
        <button
          className="button"
          disabled={ending}
          onClick={() => {
            if (paused) recorder.resume();
            else recorder.pause();
            setPaused(!paused);
          }}
        >
          <Icon n={paused ? "mic" : "pause"} />
          {paused ? T("Resume", "再開") : T("Pause", "一時停止")}
        </button>
        {(session.liveSpeech ?? speechCapabilities[session.speech].live) && !recorder.listener && (
          <button className="button" disabled={ending || opening || paused} onClick={() => void listen()}>
            {opening ? <span className="spin" aria-hidden="true" /> : <Icon n="text" />}
            {T("Live transcript", "リアルタイム文字起こし")}
          </button>
        )}
        <button className="button primary" disabled={ending} onClick={() => void end(true)}>
          <Icon n="stop" />
          {T("Finish and transcribe", "終了して文字起こし")}
        </button>
        <button
          className="button plain danger"
          disabled={ending}
          onClick={() =>
            show(
              <Confirm
                title={T("Discard this recording?", "この録音を破棄しますか？")}
                action={T("Discard", "破棄")}
                onYes={() => void end(false)}
              >
                {T("This cannot be undone.", "元に戻すことはできません。")}
              </Confirm>,
            )
          }
        >
          {T("Discard", "破棄")}
        </button>
      </div>
      <p className="hint">
        {T(
          "The recording is saved in this browser every few seconds, so closing the tab by accident will not lose it. You can open other pages while it runs.",
          "録音は数秒ごとにこのブラウザに保存されるため、誤ってタブを閉じても失われません。録音中に他のページを開くこともできます。",
        )}
      </p>
    </section>
  );
}
