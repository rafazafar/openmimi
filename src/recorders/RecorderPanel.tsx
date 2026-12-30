import { flushSync } from "react-dom";
import { syncRequest, waitForImport, type Report } from "./model/sync";
import { manifests } from "../../shared/recorders/catalog";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  IngestResult,
  NormalizedRecording,
  Reference,
  RecorderDescriptor,
} from "../../shared/recorders/types";
import { folderPath } from "../../shared/library";
import { ApiError } from "../api/transport";
import { recorderRequest, sendRecording, startPlaudOAuth, syncPlaudOAuth } from "../api/recorders";
import { T } from "../prefs";
import { Row } from "../SettingsControls";
import { useApp } from "../store";
import { Link } from "../ui";
import { ConnectionActions } from "./ConnectionActions";
import type { Source } from "./families";
import { feedback } from "./Proof";

const DeviceImport = lazy(async () => ({ default: (await import("./DeviceImport")).DeviceImport }));
const DowayImport = lazy(() => import("./DowayImport"));
export function RecorderPanel({
  source,
  adapters,
  onWorking,
}: {
  source: Source;
  adapters: RecorderDescriptor[];
  onWorking(id?: string): void;
}) {
  const { attempt, changed, folders, say, session } = useApp(),
    [busy, setBusy] = useState(false),
    [audio, setAudio] = useState(false),
    [progress, setProgress] = useState("");
  const [items, setItems] = useState<IngestResult[]>([]),
    [more, setMore] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [pending, setPending] = useState<NormalizedRecording>();
  const oauth = source.managedBy === "user" && source.authMode === "oauth";
  const oauthSyncing = oauth && source.status === "syncing";
  const oauthNeedsReconnect = oauth && source.status === "needs_reconnect";
  useEffect(() => {
    if (!oauthSyncing) return;
    const timer = window.setInterval(changed, 4000);
    return () => window.clearInterval(timer);
  }, [oauthSyncing, changed]);
  useLayoutEffect(() => {
    if (!(busy || capturing || pending)) return;
    onWorking(source.id);
    return () => onWorking();
  }, [busy, capturing, pending, source.id, onWorking]);
  const available = manifests[source.provider].paths.filter((p) => source.paths.includes(p.id));
  const device = available.find((p) => p.picker === "device")?.id;
  const Picker = device === "doway-gatt" ? DowayImport : DeviceImport;
  const okf = available.some((p) => p.picker === "okf"),
    clip = available.some((p) => p.picker === "clip");
  const flags = source.managedBy === "user" ? source.options : adapters.find((d) => d.id === device);
  const captureSource = useRef<Source | null>(null);
  const picker = useRef<Source | null>(null);
  const destination = source.folderId
    ? folderPath(folders ?? [], source.folderId)
        .map((f) => f.name)
        .join(" / ") || source.folderId
    : T("Unassigned", "未分類");
  const run = async (work: () => Promise<IngestResult[]>) => {
    setBusy(true);
    setItems([]);
    setEmpty(false);
    await attempt(async () => {
      try {
        const next = await work();
        setItems(next);
        setEmpty(!next.length);
      } catch (error) {
        if (error instanceof ApiError && error.code) throw new Error(feedback(error));
        throw error;
      }
    });
    setBusy(false);
  };
  const [notes, setNotes] = useState<Reference[]>(),
    [cursor, setCursor] = useState<string>();
  const [chosen, setChosen] = useState<string[]>([]),
    [review, setReview] = useState(false);
  async function browse(next?: string) {
    setBusy(true);
    setItems([]);
    await attempt(async () => {
      const page = await recorderRequest<{ items: Reference[]; next?: string }>("/" + source.id + "/list", {
        cursor: next,
      });
      setNotes((prev) => (next ? [...(prev ?? []), ...page.items] : page.items));
      setCursor(page.next);
    });
    setBusy(false);
  }
  async function importNotes() {
    setBusy(true);
    setItems([]);
    await attempt(async () => {
      for (const id of chosen) {
        const results = await sync(id);
        setItems((prev) => [...prev, ...results]);
        setChosen((prev) => prev.filter((item) => item !== id));
      }
      setReview(false);
      setNotes(undefined);
    });
    setBusy(false);
  }
  const sync = async (externalId?: string) => {
    const { path, body } = syncRequest(source, audio, externalId);
    const { job } = await recorderRequest<{ job: string }>(path, body);
    const report = await waitForImport(() => recorderRequest<Report>("/jobs/" + job));
    if (report.state === "failed")
      throw new Error(
        feedback(
          report.code,
          T("Import failed. Check recorder settings.", "取り込みに失敗しました。設定を確認してください。"),
        ),
      );
    if (report.state === "done") {
      setMore(report.more);
      return report.items;
    }
    throw new Error(T("Import continues in the background.", "バックグラウンドで取り込み中です。"));
  };
  // The handler retains the source displayed when capture or conversion began.
  // Only the explicit retry button uses a newly rendered destination.
  const upload = async (record: NormalizedRecording, started = source) => {
    try {
      const item = await sendRecording(started, record, (fraction) =>
        setProgress(Math.round(fraction * 100) + "%"),
      );
      setPending(undefined);
      setCapturing(false);
      return item;
    } catch (e) {
      setCapturing(false);
      if (
        device === "omi-gatt" ||
        device === "doway-gatt" ||
        (e instanceof ApiError && e.code === "configuration_changed")
      )
        setPending(record);
      if (!(e instanceof ApiError && e.code === "configuration_changed")) throw e;
      throw new Error(
        T(
          "Recorder settings changed. Review the destination before retrying.",
          "録音設定が変更されました。保存先を確認してから再試行してください。",
        ),
      );
    } finally {
      setProgress("");
    }
  };
  const importFiles = async (files: File[], started: Source) => {
    const { clipFile, selectedFiles } = await import("../../shared/recorders/files");
    const file = files[0]!;
    const record = clip
      ? await clipFile(file, file.name, file.lastModified)
      : await (async () => {
          const adapter = (await import("../../shared/recorders/protocols/okf")).okf(selectedFiles(files));
          const page = await adapter.list!({});
          if (page.items.length !== 1)
            throw new Error(T("Choose one Markdown file.", "Markdown ファイルを1つ選んでください。"));
          return adapter.read!(page.items[0]!, { audio: true });
        })();
    return record ? [await upload(record, started)] : [];
  };
  const triggerOAuthSync = async () => {
    setBusy(true);
    await attempt(async () => {
      try {
        await syncPlaudOAuth(source.id);
        say(T("Plaud sync started.", "Plaud の同期を開始しました。"));
      } catch (error) {
        if (error instanceof ApiError && error.code) throw new Error(feedback(error));
        throw error;
      } finally {
        changed();
      }
    });
    setBusy(false);
  };
  const reconnectOAuth = async () => {
    setBusy(true);
    await attempt(async () => {
      try {
        const { authorizeUrl } = await startPlaudOAuth({ connectionId: source.id });
        // Release the unsaved-recording warning before leaving for Plaud.
        flushSync(() => setBusy(false));
        window.location.assign(authorizeUrl);
      } catch (error) {
        if (error instanceof ApiError && error.code) throw new Error(feedback(error));
        throw error;
      }
    });
    setBusy(false);
  };
  const oauthBadge = oauth ? (
    <span
      className={
        "plaud-badge " +
        (oauthNeedsReconnect || source.status === "error" ? "bad" : oauthSyncing ? "syncing" : "ok")
      }
    >
      {oauthNeedsReconnect
        ? T("Needs reconnect", "再接続が必要")
        : oauthSyncing
          ? T("Syncing…", "同期中…")
          : source.status === "error"
            ? T("Error", "エラー")
            : T("Connected", "接続済み")}
    </span>
  ) : null;
  return (
    <>
      <Row
        name={
          oauth ? (
            <span className="plaud-title">
              {source.label}
              {oauthBadge}
            </span>
          ) : (
            source.label
          )
        }
        off={!adapters.length}
        hint={
          <>
            {oauth && source.accountLabel && (
              <>
                {T(`Account: ${source.accountLabel}`, `アカウント　${source.accountLabel}`)}
                <br />
              </>
            )}
            {adapters.length
              ? T(`Save to ${destination}`, `保存先　${destination}`)
              : T(
                  "Needs attention. Ask your administrator to check the settings.",
                  "管理者に設定の確認を依頼してください。",
                )}
            {oauth && (
              <>
                {" · "}
                {source.autoSync
                  ? T("Auto-sync every 15 min", "15 分ごとに自動同期")
                  : T("Manual sync only", "手動同期のみ")}
              </>
            )}
            <br />
            {(clip || okf || source.audio || device) &&
              (session.workspace?.newRecords === "private" && session.accounts
                ? T(
                    "Private by default. Project members inherit access.",
                    "既定は非公開です。プロジェクトのアクセス権を継承します。",
                  )
                : T(
                    "Workspace members may have access.",
                    "ワークスペースのメンバーが閲覧できる場合があります。",
                  ))}
            {empty && T(" No recordings found.", " 該当する記録がありません。")}
            {(clip || okf || source.audio || device) &&
              T(
                " Transcription may cost extra.",
                " 音声のみの場合は文字起こしを開始し、料金が発生する場合があります。",
              )}
            {items.map((item, i) => (
              <span key={i}>
                {" "}
                ·{" "}
                {item.id ? (
                  <Link to={"/m/" + item.id}>
                    {item.status === "existing"
                      ? T("Already imported", "取り込み済み")
                      : T("Open meeting", "記録を開く")}
                  </Link>
                ) : (
                  T("Skipped", "スキップ")
                )}
              </span>
            ))}
          </>
        }
      >
        {busy ? (
          <span role="status">
            {T("Importing…", "取り込み中…")} {progress}
          </span>
        ) : pending ? (
          <span className="picture">
            <span role="status">
              {T(
                "Recording kept on this page. Check the destination before importing.",
                "このページで録音を保持しています。取り込む前に保存先を確認してください。",
              )}
            </span>
            <button className="button" onClick={() => void run(async () => [await upload(pending)])}>
              {T(`Retry import to ${destination}`, `${destination} への取り込みを再試行`)}
            </button>
            <button
              className="button plain"
              onClick={() => {
                if (window.confirm(T("Discard this recording?", "録音を破棄しますか？")))
                  setPending(undefined);
              }}
            >
              {T("Discard recording", "録音を破棄")}
            </button>
          </span>
        ) : capturing ? null : (
          <span className="picture">
            {oauth && oauthNeedsReconnect && (
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={() => void reconnectOAuth()}
              >
                {T("Reconnect Plaud", "Plaud を再接続")}
              </button>
            )}
            {oauth && !oauthNeedsReconnect && (
              <button
                type="button"
                className="button primary"
                disabled={busy || oauthSyncing}
                onClick={() => void triggerOAuthSync()}
              >
                {oauthSyncing ? T("Syncing…", "同期中…") : T("Sync now", "今すぐ同期")}
              </button>
            )}
            {!oauth && source.cloud && manifests[source.provider].preview && !notes && (
              <button className="button primary" onClick={() => void browse()}>
                {T("Choose notes", "ノートを選択")}
              </button>
            )}
            {!oauth && source.cloud && !manifests[source.provider].preview && (
              <>
                {source.audio && (
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={audio}
                      onChange={(e) => {
                        setAudio(e.target.checked);
                        setMore(false);
                      }}
                    />
                    {T("Include audio", "音声を含める")}
                  </label>
                )}
                <button type="button" className="button primary" onClick={() => void run(sync)}>
                  {more ? T("Next page", "次のページ") : T("Sync recordings", "録音を同期")}
                </button>
              </>
            )}
            {(clip || okf) && window.isSecureContext && (
              <label className="button primary recorder-picker">
                {T("Import files", "ファイルを取り込む")}
                <input
                  className="sr"
                  type="file"
                  multiple={okf}
                  accept={okf ? ".md,.wav" : undefined}
                  onClick={() => {
                    picker.current = source;
                  }}
                  onChange={(e) => {
                    const files = Array.from(e.currentTarget.files ?? []);
                    e.currentTarget.value = "";
                    const started = picker.current ?? source;
                    picker.current = null;
                    if (files.length) void run(() => importFiles(files, started));
                  }}
                />
              </label>
            )}
          </span>
        )}
      </Row>
      {source.managedBy === "user" &&
        !source.cloud &&
        !clip &&
        !okf &&
        !device &&
        source.bridgeEligible &&
        !source.hasBridgeToken && (
          <p className="hint">
            {T(
              "Open Settings → Advanced to generate a bridge token.",
              "「設定」→「詳細設定」でブリッジトークンを発行してください。",
            )}
          </p>
        )}
      {notes && !busy && (
        <div className="comu-notes">
          {!notes.length && <p>{T("No notes found.", "ノートがありません。")}</p>}
          {notes
            .filter((n) => !review || chosen.includes(n.externalId))
            .map(({ externalId: id, title }) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(id)}
                  disabled={review}
                  onChange={(e) =>
                    setChosen(e.target.checked ? [...chosen, id] : chosen.filter((k) => k !== id))
                  }
                />{" "}
                {title}
              </label>
            ))}
          {cursor && !review && (
            <button className="link" onClick={() => void browse(cursor)}>
              {T("Load more", "さらに表示")}
            </button>
          )}
          {review && (
            <p>
              {T(
                "Import transcripts and summaries only. No audio will be transcribed.",
                "文字起こしと要約のみ取り込みます。音声の再処理はありません。",
              )}
            </p>
          )}
          <div className="picture">
            <button
              className="button"
              onClick={() => {
                if (review) setReview(false);
                else {
                  setChosen([]);
                  setNotes(undefined);
                }
              }}
            >
              {T("Back", "戻る")}
            </button>
            <button
              className="button primary"
              disabled={!chosen.length}
              onClick={() => (review ? void importNotes() : setReview(true))}
            >
              {review ? T("Import notes", "ノートを取り込む") : T("Review import", "取り込み内容を確認")} (
              {chosen.length})
            </button>
          </div>
        </div>
      )}
      {!pending && device && window.isSecureContext && (
        <Suspense fallback={null}>
          <Picker
            disabled={busy}
            onPhase={(phase) => {
              setCapturing(phase !== "idle");
              if (phase === "connecting") {
                captureSource.current = source;
                setItems([]);
                setEmpty(false);
              }
            }}
            unofficial={!!flags?.unofficial}
            experimental={!!flags?.experimental}
            upload={(record) => upload(record, captureSource.current ?? source)}
            path={device}
            model={source.model}
            firmware={source.firmware}
            done={(item) => setItems([item])}
          />
        </Suspense>
      )}
      {!busy &&
        !pending &&
        !capturing &&
        (source.managedBy === "user" ? (
          <ConnectionActions source={source} />
        ) : (
          <small>{T("Managed by the workspace administrator", "管理者が設定しています")}</small>
        ))}
    </>
  );
}
