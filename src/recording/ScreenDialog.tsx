import { useEffect, useState } from "react";
import { T } from "../prefs";
import { canCombine } from "../recorder";
import { useApp } from "../store";
import { Dialog, Select } from "../ui";
import { useRecordingSetup } from "./usePlace";
import { InlineError } from "../AsyncState";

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
  const { show } = useApp(),
    devices = useDevices(),
    [film, setFilm] = useState<Film>("screen"),
    [mic, setMic] = useState(DEFAULT),
    [camera, setCamera] = useState(DEFAULT),
    [slow, setSlow] = useState(true);
  const [left, setLeft] = useState(0),
    shares = film !== "camera";
  const { fields, starting, disabled, problem, begin } = useRecordingSetup(folder);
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
  return (
    <Dialog
      title={T("Record screen", "画面を録画")}
      wide
      dismissible={!starting}
      onClose={() => show(null)}
      onSubmit={() =>
        begin({
          mic: mic !== NONE,
          micId: mic || undefined,
          camera: film !== "screen",
          cameraId: camera || undefined,
          tab: shares,
          picture: true,
          screen: shares,
          ready: slow ? count : undefined,
        })
      }
      submit={{
        label: (
          <>
            {starting && !left && <span className="spin" aria-hidden="true" />}
            {T("Start recording", "録画を開始")}
          </>
        ),
        disabled,
      }}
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
      {fields}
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
      <InlineError text={problem} />
      {left > 0 && (
        <div className="countdown" role="timer" aria-live="assertive">
          <b key={left}>{left}</b>
        </div>
      )}
    </Dialog>
  );
}
