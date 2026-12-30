import { useEffect, useRef, useState } from "react";
import { DOWAY, DowayError, type DowayFile } from "../../shared/recorders/protocols/doway";
import type { NormalizedRecording } from "../../shared/recorders/types";
import { length, size, T, when } from "../prefs";
import { useApp } from "../store";
import type { DeviceProps, Phase } from "./DeviceImport";
import { chooseDoway } from "./dowayGatt";
import { Copy } from "./Proof";

type Device = Awaited<ReturnType<typeof chooseDoway>>;
type Listing = Awaited<ReturnType<Device["list"]>>;
type Session = { control: AbortController; adapter?: Device; stop?: AbortController };

function explanation(error: unknown) {
  if (error instanceof DowayError) {
    switch (error.code) {
      case "unsupported":
        return T(
          "This recorder did not match the DOWAY protocol. Import an audio file instead.",
          "このレコーダーは DOWAY の通信方式に対応していません。音声ファイルを直接取り込んでください。",
        );
      case "changed":
        return T(
          "The recorder or file changed. Choose the recorder again.",
          "レコーダーまたはファイルが変わりました。レコーダーを選び直してください。",
        );
      case "invalid":
        return T(
          "The recording did not pass the integrity check. No audio was uploaded.",
          "録音データの整合性を確認できませんでした。音声は送信していません。",
        );
      case "active":
        return T(
          "Stop recording on the device before importing a saved file.",
          "録音を取り込む前にレコーダーで録音を停止してください。",
        );
      case "unavailable":
        return T(
          "This recording is not ready. Check the recorder and try again.",
          "録音の準備ができていません。レコーダーを確認し、再試行してください。",
        );
    }
  }
  return T(
    "Could not read the recorder. Wake the recorder. Disconnect the DOWAY app and try again.",
    "レコーダーを読み取れません。電源を入れ、DOWAY との接続を解除し、再試行してください。",
  );
}

function bytesLabel(bytes: number) {
  return bytes < 1e6 ? Math.ceil(bytes / 1000) + " kB" : size(bytes);
}

function fileLabel(f: DowayFile) {
  return when(f.createdAt) + ":" + f.externalId.slice(-2);
}

export default function DowayImport({
  disabled,
  experimental,
  unofficial,
  onPhase,
  upload,
  done,
}: DeviceProps) {
  const { changed, say } = useApp();
  const [all, setAll] = useState(false),
    [error, setError] = useState("");
  const current = useRef<Session | null>(null);
  const [phase, update] = useState<Phase>("idle");
  const [listing, setListing] = useState<Listing>();
  const [previous, remember] = useState<BluetoothDevice>();
  const [selected, select] = useState<DowayFile>();
  const [review, setReview] = useState<NormalizedRecording>();
  const [progress, setProgress] = useState({ bytes: 0, total: 0, retries: 0 });
  const info = listing?.info;
  function step(next: Phase) {
    update(next);
    onPhase?.(next);
  }
  function reset() {
    current.current?.control.abort();
    current.current = null;
    select(undefined);
    setListing(undefined);
    setReview(undefined);
    step("idle");
  }
  useEffect(() => {
    const leave = () => {
      current.current?.control.abort();
      current.current = null;
    };
    const hide = () => {
      remember(undefined);
      reset();
    };
    addEventListener("pagehide", hide);
    return () => {
      removeEventListener("pagehide", hide);
      leave();
    };
  }, []);

  async function run(s: Session, action: () => Promise<void>) {
    setError("");
    try {
      await action();
    } catch (e) {
      if (current.current !== s) return;
      reset();
      if (!s.adapter && e instanceof DOMException && e.name === "NotFoundError") return;
      if (e instanceof DowayError && (e.code === "unsupported" || e.code === "changed")) remember(undefined);
      setError(explanation(e));
    }
  }
  function connect(known?: BluetoothDevice) {
    if (current.current) return;
    const s: Session = { control: new AbortController() };
    current.current = s;
    step("connecting");
    void run(s, async () => {
      const { signal } = s.control;
      let last = 0;
      s.adapter = await chooseDoway(
        {
          unofficial,
          experimental,
          progress(bytes, total, retries) {
            if (signal.aborted) return;
            const now = performance.now();
            if (bytes === 0 || bytes === total || now - last >= 250) {
              setProgress({ bytes, total, retries });
              last = now;
            }
          },
        },
        all,
        signal,
        known,
      );
      await listFiles(s);
    });
  }
  async function listFiles(s: Session) {
    if (!s.adapter) return;
    const list = await s.adapter.list();
    s.control.signal.throwIfAborted();
    // Hold only the browser handle for this page. Do not persist the device ID.
    remember(s.adapter.device);
    select(undefined);
    setListing(list);
    step("select");
  }
  function refresh() {
    const s = current.current;
    if (!s || phase !== "select") return;
    // Keep the original destination while refreshing the device status.
    update("connecting");
    void run(s, () => listFiles(s));
  }

  async function save(s: Session, record: NormalizedRecording) {
    if (current.current !== s) return;
    step("saving");
    try {
      const result = await upload(record);
      if (current.current === s) {
        done?.(result);
        changed();
      }
    } catch {
      if (current.current === s)
        say(
          T(
            "Import failed. Keep this page open to retry.",
            "取り込みに失敗しました。このページを開いたまま再試行してください。",
          ),
        );
    } finally {
      if (current.current === s) reset();
    }
  }
  function download() {
    const s = current.current;
    if (!s?.adapter || !selected || phase !== "select") return;
    const device = s.adapter;
    setProgress({ bytes: 0, total: selected.size, retries: 0 });
    step("downloading");
    void run(s, async () => save(s, await device.read(selected)));
  }
  function capture() {
    const s = current.current;
    if (!s?.adapter || phase !== "select") return;
    const device = s.adapter;
    const stop = (s.stop = new AbortController());
    setProgress({ bytes: 0, total: 0, retries: 0 });
    step("live");
    void run(s, async () => {
      let last = 0;
      const record = await device.captureSegment(stop.signal, (bytes) => {
        const now = performance.now();
        if (current.current === s && now - last >= 250) {
          setProgress({ bytes, total: 0, retries: 0 });
          last = now;
        }
      });
      if (current.current !== s) return;
      setReview(record);
      step("review");
    });
  }
  if (!navigator.bluetooth?.requestDevice || !experimental || !unofficial)
    return (
      <p className="hint">
        {T(
          "Use a browser with Web Bluetooth and allow experimental access in Settings.",
          "Web Bluetooth 対応のブラウザを使用し、設定で試験運用中の接続を許可してください。",
        )}
      </p>
    );
  const percent = progress.total ? Math.floor((progress.bytes / progress.total) * 100) : 0;
  return (
    <div className="device-step doway" data-phase={phase}>
      {phase === "idle" && (
        <>
          {previous && (
            <button
              type="button"
              className="button primary"
              disabled={disabled}
              onClick={() => connect(previous)}
            >
              {T("Reconnect last recorder", "前回のレコーダーに再接続")}
            </button>
          )}
          <button
            type="button"
            className={previous ? "button" : "button primary"}
            disabled={disabled}
            onClick={() => connect()}
          >
            {T("Choose recorder", "レコーダーを選択")}
          </button>
          <label className="inline-check">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            {T("Show all Bluetooth devices", "すべての Bluetooth 端末を表示")}
          </label>
        </>
      )}
      {phase === "connecting" && (
        <span role="status">
          <i className="spin" />
          {T("Checking the recorder…", "レコーダーを確認中…")}
        </span>
      )}
      {phase === "select" && listing && info && (
        <>
          <div className="doway-info">
            <strong>
              {info.tested ? T("Tested device", "動作確認済み") : T("Unverified device", "動作未確認")} ·{" "}
              {info.firmware}
            </strong>
            {info.battery !== undefined && (
              <small>
                {T("Battery", "電池残量")} {info.battery}%
              </small>
            )}
          </div>
          {info.active ? (
            <p>
              {T(
                "Recording in progress. Stop on the recorder before importing saved files.",
                "録音中です。保存済みの録音を取り込む前に、レコーダーで録音を停止してください。",
              )}
            </p>
          ) : listing.items.length ? (
            <fieldset className="doway-files">
              <legend>{T("Select a recording", "録音を選択")}</legend>
              {listing.items.map((f) => (
                <label key={f.externalId}>
                  <input
                    type="radio"
                    name="doway-file"
                    disabled={!f.size || f.size > DOWAY.limit}
                    checked={selected === f}
                    onChange={() => select(f)}
                  />
                  {fileLabel(f)}
                  <small>
                    {!f.size
                      ? T("Not ready", "準備中")
                      : f.size > DOWAY.limit
                        ? T("Over 256 MiB", "256 MiB 超")
                        : bytesLabel(f.size)}
                  </small>
                </label>
              ))}
            </fieldset>
          ) : (
            <p>{T("No recordings found.", "録音がありません。")}</p>
          )}
          {info.active && info.tested && info.live && (
            <>
              <p className="hint">
                {T(
                  "Copy audio from this point. The recorder will continue to record when you end the copy.",
                  "ここから音声をコピーします。コピーの終了後もレコーダーは録音を続けます。",
                )}
              </p>
              <button type="button" className="button primary" onClick={capture}>
                {T("Capture live audio", "音声のコピーを開始")}
              </button>
            </>
          )}
          {!info.active && listing.items.length > 0 && (
            <button
              type="button"
              className="button primary"
              disabled={!selected || disabled}
              onClick={download}
            >
              {T("Import recording", "録音を取り込む")}
            </button>
          )}
          <button type="button" className="link doway-refresh" onClick={refresh}>
            {T("Refresh recordings", "録音一覧を更新")}
          </button>
          <details className="doway-details">
            <summary>{T("Compatibility details", "互換性の詳細")}</summary>
            <Copy
              label={T("Protocol details", "通信方式の詳細")}
              value={`DOWAY B0B0 · FW ${info.firmware} · B0B1/B0B2/B0B4${info.live ? " + B0B3" : ""} · ${info.tested ? "tested" : "experimental"}`}
            />
          </details>
        </>
      )}
      {phase === "downloading" && (
        <>
          <span role="status">
            {progress.retries
              ? T(`Resuming · retry ${progress.retries}`, `再開中・再試行 ${progress.retries} 回目`)
              : T("Downloading", "受信中")}{" "}
            · {percent}%
          </span>
          <progress
            aria-label={T("Bluetooth transfer", "Bluetooth 転送")}
            value={progress.bytes}
            max={progress.total}
          />
          <small>
            {bytesLabel(progress.bytes)} / {bytesLabel(progress.total)}
          </small>
        </>
      )}
      {phase === "live" && (
        <>
          <span role="status">
            {progress.bytes
              ? T("Capturing", "コピー中") + " · " + bytesLabel(progress.bytes)
              : T("Waiting for audio…", "音声を待っています…")}
          </span>
          <button
            className="button primary"
            type="button"
            disabled={progress.bytes < 1024}
            onClick={() => current.current?.stop?.abort("save")}
          >
            {T("End copy and review", "コピーを終了して確認")}
          </button>
        </>
      )}
      {phase === "review" && review && (
        <>
          <span role="status">
            {T("Live audio", "コピーした音声")} · {length(review.duration)}
          </span>
          <button
            className="button primary"
            type="button"
            disabled={disabled}
            onClick={() => void save(current.current!, review)}
          >
            {T("Import recording", "録音を取り込む")}
          </button>
        </>
      )}
      {phase === "saving" && (
        <span role="status">
          <i className="spin" />
          {T("Importing…", "取り込み中…")}
        </span>
      )}
      {phase !== "idle" && phase !== "saving" && (
        <button
          type="button"
          className="button"
          onClick={() => {
            if (
              (phase === "review" || phase === "live") &&
              !window.confirm(T("Discard the local copy?", "コピーを破棄しますか？"))
            )
              return;
            reset();
          }}
        >
          {phase === "live" || phase === "review"
            ? T("Discard copy", "コピーを破棄")
            : T("Cancel", "キャンセル")}
        </button>
      )}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
