import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { folderPath } from "../../shared/library";
import type { Summary } from "../../shared/recorders/connections";
import { DowayError } from "../../shared/recorders/protocols/doway";
import type { IngestResult, NormalizedRecording } from "../../shared/recorders/types";
import { sendRecording } from "../api/recorders";
import { inOrder } from "../New";
import { length, T } from "../prefs";
import { useApp } from "../store";
import { Link, Select } from "../ui";
import { chooseDoway } from "./dowayGatt";
import { BluetoothIcon, DowayList, RecorderHeader } from "./DowayList";
import { browserHint, bytesLabel, explanation, uploadError } from "./dowayMessages";
import { dowayAccess, dowayHistory, dowaySource, type Imported } from "./dowaySource";
import { Device } from "./icons";
import { AudioUpload } from "./MethodPicker";
import { useDowayDevice } from "./useDowayDevice";

type Adapter = Awaited<ReturnType<typeof chooseDoway>>;
type Listing = Awaited<ReturnType<Adapter["list"]>> & { history?: Imported };
type Session = {
  control: AbortController;
  adapter?: Adapter;
  stop?: AbortController;
  source?: Summary;
  progress?: (received: number, total: number, retries: number) => void;
};
type Phase = "idle" | "connecting" | "select" | "refreshing" | "live" | "review" | "saving" | "retry";
type Props = { sources: Summary[]; disabled: boolean; lock(value: boolean): void; activate(): void };

export default function DowayImport({ disabled, sources, lock, activate }: Props) {
  const { session, changed, folders, loadFolders } = useApp();
  const [offerAll, setOfferAll] = useState(false),
    [error, setError] = useState("");
  const current = useRef<Session | null>(null);
  const [phase, step] = useState<Phase>("idle");
  const [folder, setFolder] = useState("");
  const [result, setResult] = useState<IngestResult>();
  const [uploaded, setUploaded] = useState(0);
  const [listing, setListing] = useState<Listing>();
  const { previous, checking, remember } = useDowayDevice(session);
  const [review, setReview] = useState<NormalizedRecording>();
  const [liveBytes, setLiveBytes] = useState(0);
  const projects = inOrder(folders ?? [])
    .filter(({ f }) => f.level === 2)
    .map(
      ({ f }) =>
        [
          f.id,
          folderPath(folders!, f.id)
            .map((p) => p.name)
            .join(" / "),
        ] as const,
    );
  const unavailable = !!folder && !projects.some(([id]) => id === folder);
  const busy = phase === "saving" || phase === "retry" || phase === "live" || phase === "review";
  useLayoutEffect(() => {
    if (!busy) return;
    lock(true);
    return () => lock(false);
  }, [busy, lock]);
  function reset() {
    current.current?.control.abort();
    current.current = null;
    setListing(undefined);
    setReview(undefined);
    setError("");
    step("idle");
  }
  useEffect(() => {
    addEventListener("pagehide", reset);
    return () => {
      removeEventListener("pagehide", reset);
      current.current?.control.abort();
      current.current = null;
    };
  }, []);

  async function run(s: Session, action: () => Promise<void>) {
    setError("");
    try {
      await action();
    } catch (e) {
      if (current.current !== s) return;
      if (phase === "select" && listing && !(e instanceof DowayError && e.code === "changed")) {
        step("select");
        setError(explanation(e));
        return;
      }
      reset();
      setOfferAll(true);
      if (!s.adapter && e instanceof DOMException && e.name === "NotFoundError") return;
      if (
        previous &&
        s.adapter?.device === previous &&
        ((e instanceof DowayError && (e.code === "unsupported" || e.code === "changed")) ||
          (e instanceof DOMException &&
            ["SecurityError", "NotAllowedError", "NotFoundError"].includes(e.name)))
      )
        remember();
      setError(explanation(e));
    }
  }
  function connect(known?: BluetoothDevice, all = false) {
    if (current.current || disabled) return;
    activate();
    setResult(undefined);
    setFolder(sources[0]?.folderId ?? "");
    const s: Session = { control: new AbortController() };
    current.current = s;
    step("connecting");
    void run(s, async () => {
      const { signal } = s.control;
      let last = 0;
      s.adapter = await chooseDoway(
        {
          ...dowayAccess,
          progress(bytes, total, retries) {
            if (signal.aborted) return;
            const now = performance.now();
            if (bytes === 0 || bytes === total || now - last >= 250) {
              s.progress?.(bytes, total, retries);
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
    const { signal } = s.control;
    const [list, history] = await Promise.all([
      s.adapter.list(),
      dowayHistory(signal).catch(() => undefined),
    ]);
    signal.throwIfAborted();
    remember(s.adapter.device);
    setOfferAll(false);
    setListing({ ...list, history });
    step("select");
  }
  function refresh() {
    const s = current.current;
    if (!s || phase !== "select") return;
    step("refreshing");
    void run(s, async () => {
      await Promise.all([listFiles(s), loadFolders().catch(() => changed())]);
    });
  }

  async function save(record: NormalizedRecording, target: string, progress: (fraction: number) => void) {
    const s = current.current!;
    const { signal } = s.control;
    const source = await dowaySource(s.source ? [s.source, ...sources] : sources, target, signal);
    signal.throwIfAborted();
    s.source = source;
    try {
      return await sendRecording(source, record, progress, source.managedBy === "user" ? target : undefined);
    } catch (e) {
      s.source = undefined;
      throw e;
    }
  }
  async function saveLive() {
    const s = current.current;
    if (!s || !review) return;
    setError("");
    setUploaded(0);
    step("saving");
    try {
      const item = await save(review, folder, setUploaded);
      if (current.current !== s) return;
      setResult(item);
      reset();
    } catch (e) {
      if (current.current !== s) return;
      setError(uploadError(e));
      step("retry");
    } finally {
      changed();
    }
  }
  function capture() {
    const s = current.current;
    if (!s?.adapter || phase !== "select") return;
    const device = s.adapter;
    const stop = (s.stop = new AbortController());
    setLiveBytes(0);
    step("live");
    void run(s, async () => {
      let last = 0;
      const record = await device.captureSegment(stop.signal, (bytes) => {
        const now = performance.now();
        if (current.current === s && now - last >= 250) {
          setLiveBytes(bytes);
          last = now;
        }
      });
      if (current.current !== s) return;
      setReview(record);
      step("review");
    });
  }
  const supported = window.isSecureContext && typeof navigator.bluetooth?.requestDevice === "function";
  if (phase === "idle")
    return (
      <div className="method-picker doway doway-start" data-phase="idle">
        <div className="recorder-hero">
          <Device provider="doway" />
        </div>
        <h2>Doway</h2>
        {!supported ? (
          <>
            <p>{browserHint()}</p>
            <AudioUpload primary />
          </>
        ) : (
          <>
            {result?.id ? (
              <>
                <p role="status">
                  {result.status === "existing"
                    ? T("Already imported", "取り込み済み")
                    : T("Recording imported", "録音を取り込みました")}
                </p>
                <Link className="button primary" to={"/m/" + result.id}>
                  {T("Open meeting", "記録を開く")}
                </Link>
              </>
            ) : (
              <p>{T("Choose the recordings you want to save.", "取り込む録音を選択できます。")}</p>
            )}
            <button
              type="button"
              className={result ? "button" : "button primary"}
              disabled={disabled || checking}
              onClick={() => connect(previous)}
            >
              <BluetoothIcon />
              {checking
                ? T("Checking…", "確認中…")
                : previous
                  ? T("Reconnect last recorder", "前回のレコーダーに再接続")
                  : T("Import over Bluetooth", "Bluetooth で取り込む")}
            </button>
            {previous && (
              <div className="doway-options">
                <button type="button" className="link" disabled={disabled} onClick={() => connect()}>
                  {error
                    ? T("Choose a recorder", "レコーダーを選択")
                    : T("Choose another recorder", "別のレコーダーを選択")}
                </button>
                <button
                  type="button"
                  className="link"
                  aria-label={T("Forget last recorder", "前回のレコーダーの登録を解除")}
                  title={T("Forget this recorder in OpenMimi", "OpenMimi でこのレコーダーの登録を解除")}
                  onClick={() => {
                    remember();
                    setError("");
                    setOfferAll(false);
                  }}
                >
                  {T("Forget", "登録を解除")}
                </button>
              </div>
            )}
            {error && (
              <p className="problem" role="alert">
                {error}
              </p>
            )}
            {offerAll && (
              <button
                type="button"
                className="link"
                disabled={disabled}
                onClick={() => connect(undefined, true)}
              >
                {T("Try all Bluetooth devices", "すべての Bluetooth 端末から選択")}
              </button>
            )}
            {error && <AudioUpload />}
          </>
        )}
      </div>
    );

  if (!listing || !current.current?.adapter)
    return (
      <div className="method-picker doway" data-phase="connecting">
        <p role="status">
          <i className="spin" /> {T("Connecting…", "接続中…")}
        </p>
        <button className="link" onClick={reset}>
          {T("Cancel", "キャンセル")}
        </button>
      </div>
    );

  const { info, items, history } = listing;
  const recorder = info.tested ? "X Note" : "Doway";
  const heading = { recorder, info, refresh, close: reset, refreshing: phase === "refreshing" };
  if (!info.active)
    return (
      <DowayList
        {...heading}
        items={items}
        history={history}
        error={error}
        projects={projects}
        defaultProject={folder}
        disabled={disabled}
        lock={lock}
        reconnect={async (cancel) => {
          const adapter = current.current!.adapter!;
          await adapter.reselect(cancel);
          remember(adapter.device);
        }}
        read={(file, cancel, progress) => {
          const s = current.current!;
          s.progress = progress;
          return s.adapter!.read(file, {}, cancel);
        }}
        remove={async (file, cancel, progress, verify, removing) => {
          const s = current.current!;
          s.progress = progress;
          try {
            const list = await s.adapter!.remove(file, verify, cancel, removing);
            if (current.current === s) setListing((old) => old && { ...old, ...list });
          } catch (error) {
            if (current.current === s && error instanceof DowayError && error.code === "uncertain") {
              // Only a new directory read can resolve a lost acknowledgement.
              setListing((old) => old && { ...old, info: { ...old.info, cleanup: false, free: undefined } });
            }
            throw error;
          }
        }}
        save={save}
        imported={(key, id, target, existing) => {
          setListing((old) => {
            if (!old) return old;
            const history = new Map(old.history);
            const prior = existing && [...history.values()].find((item) => item.id === id);
            history.set(key, prior || { id, folderId: target || null });
            return { ...old, history };
          });
        }}
      />
    );

  return (
    <div className="doway doway-library" data-phase={phase}>
      <RecorderHeader {...heading} busy={busy} />
      <section className="doway-live">
        {(phase === "select" || phase === "refreshing") && (
          <>
            <h3>{T("Recording in progress", "録音中")}</h3>
            <p>
              {T(
                "To import saved recordings, stop recording on the device and refresh the list.",
                "保存済みの録音を取り込むには、レコーダーで録音を停止して一覧を更新してください。",
              )}
            </p>
            {info.tested && info.live && (
              <>
                <p>
                  {T(
                    "You can also copy audio from now on. The recorder will keep recording when you end the copy.",
                    "ここから音声をコピーすることもできます。コピーの終了後もレコーダーは録音を続けます。",
                  )}
                </p>
                <button
                  type="button"
                  className="button primary"
                  disabled={phase !== "select"}
                  onClick={capture}
                >
                  {T("Capture live audio", "音声のコピーを開始")}
                </button>
              </>
            )}
          </>
        )}
        {phase === "live" && (
          <>
            <span role="status">
              {liveBytes
                ? T("Capturing", "コピー中") + " · " + bytesLabel(liveBytes)
                : T("Waiting for audio…", "音声を待っています…")}
            </span>
            <button
              className="button primary"
              type="button"
              disabled={liveBytes < 1024}
              onClick={() => current.current?.stop?.abort("save")}
            >
              {T("End copy and review", "コピーを終了して確認")}
            </button>
          </>
        )}
        {error && (
          <p className="problem" role="alert">
            {error}
          </p>
        )}
        {review && (phase === "review" || phase === "retry") && (
          <>
            <span role="status">
              {T("Live audio", "コピーした音声")} · {length(review.duration)}
            </span>
            {(projects.length > 0 || unavailable) && (
              <label className="field">
                <span>{T("Project", "プロジェクト")}</span>
                <Select
                  value={folder}
                  onChange={setFolder}
                  options={[
                    ["", T("Unassigned", "未分類")],
                    ...(unavailable ? [[folder, T("Choose a project", "プロジェクトを選択")] as const] : []),
                    ...projects,
                  ]}
                />
              </label>
            )}
            <small>
              {T("Transcription may cost extra.", "文字起こしには料金が発生する場合があります。")}
            </small>
            <button
              type="button"
              className="button primary"
              disabled={disabled || unavailable}
              onClick={saveLive}
            >
              {phase === "retry"
                ? T("Retry import", "取り込みを再試行")
                : T("Import recording", "録音を取り込む")}
            </button>
          </>
        )}
        {phase === "saving" && (
          <span role="status">
            <i className="spin" /> {T("Importing…", "取り込み中…")}{" "}
            {uploaded > 0 && Math.round(uploaded * 100) + "%"}
          </span>
        )}
        {busy && phase !== "saving" && (
          <button
            type="button"
            className="button"
            onClick={() => {
              if (window.confirm(T("Discard the local copy?", "コピーを破棄しますか？"))) reset();
            }}
          >
            {T("Discard copy", "コピーを破棄")}
          </button>
        )}
      </section>
    </div>
  );
}
