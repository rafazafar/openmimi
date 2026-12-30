import { useEffect, useRef, useState } from "react";
import { captureWav, omiGatt, pocketDevice } from "../../shared/recorders/hardware";
import { check } from "../../shared/recorders/normalize";
import { jensenFilters } from "../../shared/recorders/protocols/jensen";
import { OMI } from "../../shared/recorders/protocols/omiGatt";
import { POCKET, pocketFirmware } from "../../shared/recorders/protocols/pocketLibre";
import type {
  IngestResult,
  NormalizedRecording,
  RecorderAdapter,
  Reference,
} from "../../shared/recorders/types";
import { message, T } from "../prefs";
import { useApp } from "../store";
import { bluetooth } from "./gatt";
import { browserOpus } from "./opus";
import { chooseJensen } from "./usb";

export type Phase = "idle" | "connecting" | "live" | "review" | "select" | "downloading" | "saving";
export type DeviceProps = {
  onPhase?(phase: Phase): void;
  disabled?: boolean;
  unofficial: boolean;
  experimental: boolean;
  upload(record: NormalizedRecording): Promise<IngestResult>;
  path: string;
  model?: string;
  firmware?: string;
  done?(item: IngestResult): void;
};
type Session = { control: AbortController; adapter?: RecorderAdapter; disconnect?(): void };
async function end(session: Session) {
  session.control.abort();
  try {
    await session.adapter?.close?.();
  } finally {
    session.disconnect?.();
  }
}

function elapsedTime(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

function RecordingStatus({ level }: { level: { current: number } }) {
  const [bars, setBars] = useState<number[]>(() => Array(32).fill(0));
  useEffect(() => {
    const timer = setInterval(() => {
      const peak = level.current;
      level.current = 0;
      setBars((prev) => [...prev.slice(1), peak]);
    }, 100);
    return () => clearInterval(timer);
  }, [level]);
  const [seconds, elapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => elapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <span className="omi-live">
        <span role="status">{T("Recording", "録音中")}</span>
        <span role="timer">{elapsedTime(seconds)}</span>
      </span>
      <span className="omi-level" aria-hidden="true">
        {bars.map((peak, i) => (
          <i key={i} style={{ height: 4 + Math.min(36, Math.sqrt(peak / 32768) * 48) }} />
        ))}
      </span>
    </>
  );
}

/** Use only the opt-ins from the saved connection or enabled legacy descriptor. */
export function DeviceImport({
  onPhase,
  disabled,
  unofficial,
  experimental,
  upload,
  path,
  model = "",
  firmware = "",
  done,
}: DeviceProps) {
  const { changed } = useApp();
  const [error, setError] = useState("");
  async function attempt(job: () => Promise<void>) {
    setError("");
    try {
      await job();
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotFoundError") return;
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(
        e instanceof DOMException
          ? T(
              "Check the device and browser permissions, then try again.",
              "端末とブラウザの権限を確認して、もう一度お試しください。",
            )
          : message(e),
      );
    }
  }
  const [date, setDate] = useState(""),
    [keyFile, setKeyFile] = useState<File>(),
    [files, setFiles] = useState<Reference[]>([]);
  const [phase, update] = useState<Phase>("idle");
  const setPhase = (next: Phase) => {
    update(next);
    onPhase?.(next);
  };
  const level = useRef(0);
  const [review, setReview] = useState<NormalizedRecording>();
  const active = useRef<Session | null>(null);
  useEffect(
    () => () => {
      const current = active.current;
      active.current = null;
      if (current) void end(current).catch(() => undefined);
    },
    [],
  );
  const usb = path === "hidock-jensen",
    pocket = path === "pocket-libre";
  const profile = { model, firmware, unofficial, experimental };
  const supported = usb
    ? !!navigator.usb?.requestDevice && !!jensenFilters(profile).length
    : !!navigator.bluetooth?.requestDevice && (!pocket || (unofficial && pocketFirmware(firmware)));
  const label = usb
    ? T("Experimental USB", "実験的な USB 接続")
    : pocket
      ? T("Unofficial Bluetooth", "非公式 Bluetooth 接続")
      : "Bluetooth";

  async function reset(session: Session) {
    if (active.current !== session) return;
    active.current = null;
    setFiles([]);
    setPhase("idle");
    await end(session);
  }
  async function connect() {
    if (active.current) return;
    const session: Session = { control: new AbortController() };
    const { signal } = session.control;
    const timeout = setTimeout(() => {
      if (active.current !== session) return;
      setError(
        T(
          "The device did not respond. Turn it on and try again.",
          "端末が応答しません。電源を入れて、もう一度お試しください。",
        ),
      );
      void reset(session).catch(() => undefined);
    }, 60000);
    active.current = session;
    setPhase("connecting");
    let selecting = false;
    try {
      if (usb) session.adapter = await chooseJensen(profile, signal);
      else {
        const gatt = await bluetooth(pocket ? POCKET.service : OMI.service, signal);
        session.disconnect = gatt.close;
        if (!pocket) {
          let heard = false;
          level.current = 0;
          const record = await captureWav(omiGatt(gatt, browserOpus()), signal, (chunk) => {
            if (active.current !== session || signal.aborted) return;
            if (!heard) {
              heard = true;
              clearTimeout(timeout);
              setPhase("live");
            }
            const pcm = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
            for (let i = 0; i + 1 < pcm.byteLength; i += 2)
              level.current = Math.max(level.current, Math.abs(pcm.getInt16(i, true)));
          });
          if (active.current !== session) return;
          active.current = null;
          setReview(record);
          setPhase("review");
          return;
        }
        check(keyFile && keyFile.size <= 64);
        const key = (await keyFile.text()).trim();
        session.adapter = await pocketDevice(gatt, { key, firmware, unofficial }, signal);
      }
      const page = await session.adapter.list!({ start: date }, signal);
      check(page.items.length, T("No recordings found.", "該当する記録がありません。"));
      signal.throwIfAborted();
      setFiles(page.items);
      setPhase("select");
      selecting = true;
    } catch (e) {
      if (signal.aborted && signal.reason !== "save") return;
      throw e;
    } finally {
      clearTimeout(timeout);
      if (!selecting) {
        if (active.current === session) await reset(session);
        else await end(session);
      }
    }
  }
  async function importCapture() {
    if (!review) return;
    setPhase("saving");
    try {
      const result = await upload(review);
      done?.(result);
      changed();
    } finally {
      setReview(undefined);
      setPhase("idle");
    }
  }
  async function download(file: Reference) {
    const session = active.current;
    if (!session?.adapter) return;
    setPhase("saving");
    const timeout = setTimeout(() => session.control.abort(), 30 * 60 * 1000);
    try {
      const record = await session.adapter.read!(file, {}, session.control.signal);
      check(record);
      session.control.signal.throwIfAborted();
      const result = await upload(record);
      done?.(result);
      changed();
    } finally {
      clearTimeout(timeout);
      await reset(session);
    }
  }
  if (!supported)
    return (
      <p className="hint">
        {usb
          ? T(
              "Use a browser with USB support and check the firmware version.",
              "USB 対応のブラウザでファームウェアのバージョンを確認してください。",
            )
          : T(
              "Use a browser that supports Bluetooth for this device.",
              "この端末の Bluetooth 接続に対応するブラウザを使用してください。",
            )}
      </p>
    );
  const omi = !usb && !pocket;
  return (
    <div className="device-step" data-phase={phase}>
      {phase === "idle" && !omi && (
        <p className="hint">
          {label} ·{" "}
          {usb
            ? model + " " + firmware
            : T(
                "Choose a date and a local session key file. The key stays on this device.",
                "日付と端末内のセッションキーファイルを選択します。キーは送信されません。",
              )}
        </p>
      )}
      <div className="picture">
        {phase === "idle" && (
          <>
            {pocket && (
              <>
                <input
                  type="date"
                  aria-label={T("Recording date", "録音日")}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
                <input
                  type="file"
                  style={{ maxWidth: "100%" }}
                  aria-label={T("Session key file", "セッションキーファイル")}
                  onChange={(e) => setKeyFile(e.target.files?.[0])}
                />
              </>
            )}
            <button
              type="button"
              className="button primary"
              disabled={disabled || (pocket && (!date || !keyFile))}
              onClick={() => void attempt(connect)}
            >
              {omi ? T("Choose Omi and record", "Omi を選んで録音") : T("Choose device", "端末を選択")}
            </button>
          </>
        )}
        {phase === "connecting" && (
          <span role="status">
            <i className="spin" /> {T("Waiting for the device…", "端末の応答を待っています…")}
          </span>
        )}
        {phase === "live" && (
          <>
            <RecordingStatus level={level} />
            <button
              type="button"
              className="button destructive"
              onClick={() => {
                active.current?.control.abort("save");
              }}
            >
              {T("Stop and review", "停止して確認")}
            </button>
          </>
        )}
        {phase === "review" && review && (
          <>
            <span role="status">
              {T("Omi recording", "Omi の録音")} · {elapsedTime(review.duration ?? 0)}
            </span>
            <button
              type="button"
              className="button primary"
              disabled={disabled}
              onClick={() => void attempt(importCapture)}
            >
              {T("Import recording", "録音を取り込む")}
            </button>
          </>
        )}
        {phase === "select" && (
          <select
            style={{ maxWidth: "100%" }}
            aria-label={T("Import recording", "録音を取り込む")}
            defaultValue=""
            onChange={(e) => {
              const file = files[Number(e.target.value)];
              if (file) void attempt(() => download(file));
            }}
          >
            <option value="" disabled>
              {T("Import recording…", "録音を取り込む…")}
            </option>
            {files.map((f, i) => (
              <option key={i} value={i}>
                {f.externalId}
              </option>
            ))}
          </select>
        )}
        {phase === "saving" && <span role="status">{T("Importing…", "取り込み中…")}</span>}
        {phase !== "idle" && phase !== "saving" && (
          <button
            type="button"
            className="button"
            onClick={() => {
              if (
                (phase === "live" || review) &&
                !window.confirm(T("Discard this recording?", "録音を破棄しますか？"))
              )
                return;
              if (review) {
                setReview(undefined);
                setPhase("idle");
                return;
              }
              const session = active.current;
              if (session) void attempt(() => reset(session));
            }}
          >
            {phase === "live" || review ? T("Discard", "破棄") : T("Cancel", "キャンセル")}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="problem">
          {error}
        </p>
      )}
    </div>
  );
}
