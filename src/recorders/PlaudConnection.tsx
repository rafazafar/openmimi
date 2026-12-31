import { useState } from "react";
import { folderPath } from "../../shared/library";
import type { Connection, SyncSummary } from "../../shared/recorders/connections";
import { startPlaudOAuth, syncPlaudOAuth } from "../api/recorders";
import { ApiError } from "../api/transport";
import { N, T, when } from "../prefs";
import { useApp } from "../store";
import { Icon } from "../ui";
import { ConnectionActions } from "./ConnectionActions";
import { Device } from "./icons";
import { feedback, useProofLifetime } from "./Proof";
import "./plaud.css";

function counts({ imported, existing, skipped, failed }: Partial<SyncSummary>) {
  return [
    imported && T(`${imported} imported`, `新規 ${imported} 件`),
    existing && T(`${existing} already imported`, `取り込み済み ${existing} 件`),
    skipped && T(`${skipped} skipped`, `スキップ ${skipped} 件`),
    failed && T(`${failed} failed`, `失敗 ${failed} 件`),
  ]
    .filter(Boolean)
    .join(T(" · ", "・"));
}

function guidance(s: Connection) {
  if (s.lastError && s.lastError !== "unavailable") return feedback(s.lastError);
  return s.autoSync
    ? T("OpenMimi will retry automatically.", "次の自動同期で再試行します。")
    : T("Check your connection and try again.", "接続を確認して、もう一度お試しください。");
}

function result(s: Connection, syncing: boolean, summary: SyncSummary | null | undefined) {
  if (syncing)
    return {
      title: T("Checking Plaud Cloud for recordings", "Plaud Cloud の録音を確認しています"),
      note: T("Sync continues if you leave this page.", "このページを閉じても同期は続きます。"),
    };
  if (s.status === "needs_reconnect")
    return {
      title: T("Sign in again to resume syncing", "もう一度ログインして同期を再開してください"),
      note: T(
        "Your imported recordings will stay in OpenMimi.",
        "取り込み済みの録音は OpenMimi に残ります。",
      ),
    };
  // An item can fail even when the overall connection remains active.
  if (summary?.failed) {
    const successful = counts({
      imported: summary.imported,
      existing: summary.existing,
      skipped: summary.skipped,
    });
    return {
      title: N(
        summary.failed,
        "recording failed to import",
        "recordings failed to import",
        " 件の録音を取り込めませんでした",
      ),
      note: [successful, guidance(s)].filter(Boolean).join(T(". ", "。")),
    };
  }
  if (s.status === "error")
    return { title: T("Couldn’t sync recordings", "録音を同期できませんでした"), note: guidance(s) };
  if (!summary)
    return {
      title: s.lastSyncAt
        ? T("Last sync complete", "前回の同期が完了しました")
        : T("Ready for the first sync", "初回の同期ができます"),
      note: "",
    };
  if (!counts(summary))
    return {
      title: T("No recordings found", "録音が見つかりません"),
      note: T(
        "Turn on Cloud Sync in the Plaud app, then sync again after the upload.",
        "Plaud アプリでクラウド同期を有効にし、録音のアップロード後にもう一度同期してください。",
      ),
    };
  return {
    title: summary.imported
      ? N(summary.imported, "recording imported", "recordings imported", " 件の録音を取り込みました")
      : T("No new recordings", "新しい録音はありません"),
    note: counts({ existing: summary.existing, skipped: summary.skipped }),
  };
}

export function PlaudConnection({ source: s, browse }: { source: Connection; browse(): void }) {
  const { attempt, folders, session } = useApp();
  const begin = useProofLifetime();
  const [sending, setSending] = useState(false);
  // The catalog retains the old object until the first read after the sync request.
  const [queued, setQueued] = useState<Connection>();
  const reconnect = s.status === "needs_reconnect";
  const syncing = !reconnect && (sending || queued === s || s.status === "syncing");

  async function start() {
    const active = begin();
    setSending(true);
    await attempt(async () => {
      try {
        if (reconnect) {
          const { authorizeUrl } = await startPlaudOAuth({ connectionId: s.id });
          if (active()) window.location.assign(authorizeUrl);
        } else {
          await syncPlaudOAuth(s.id);
          setQueued(s);
        }
      } catch (error) {
        if (!reconnect && error instanceof ApiError && error.code === "sync_in_progress") {
          setQueued(s);
          return;
        }
        if (error instanceof ApiError && error.code) throw new Error(feedback(error));
        throw error;
      }
    });
    setSending(false);
  }

  const folder = s.folderId
    ? folderPath(folders ?? [], s.folderId)
        .map((f) => f.name)
        .join(" / ") ||
      (folders ? T("Project unavailable", "プロジェクトを利用できません") : T("Loading…", "読み込み中…"))
    : T("Unassigned", "未分類");
  const account =
    s.accountLabel && s.accountLabel !== s.accountId && !/^[a-f0-9-]{24,}$/i.test(s.accountLabel)
      ? s.accountLabel
      : null;
  // A failed request can leave a previous run's counts in the catalog.
  const previous =
    syncing ||
    reconnect ||
    (s.status === "error" && (!s.lastSyncSummary?.failed || s.lastSyncSummary.at < s.updatedAt));
  const summary = previous ? null : s.lastSyncSummary;
  const failed = !syncing && (s.status === "error" || !!summary?.failed);
  const partial = !!summary?.failed && !!summary.imported;
  const last = s.lastSyncSummary?.at ?? s.lastSyncAt;
  const outcome = result(s, syncing, summary);
  return (
    <div className="plaud-connection">
      <div className="plaud-head">
        <Device provider={s.provider} />
        <div className="plaud-identity">
          <h2>{s.label}</h2>
          <div className="plaud-account">
            <span className={reconnect || failed ? "attention" : ""}>
              {reconnect
                ? T("Sign-in required", "再ログインが必要")
                : partial
                  ? T("Partial sync", "一部同期済み")
                  : failed
                    ? T("Sync failed", "同期失敗")
                    : T("Connected", "接続済み")}
            </span>
            {account && <span title={account}>{account}</span>}
          </div>
        </div>
        <button
          type="button"
          className="button primary plaud-sync"
          disabled={sending || syncing}
          aria-busy={sending || syncing}
          aria-label={reconnect ? T("Reconnect Plaud", "Plaud を再接続") : undefined}
          onClick={() => void start()}
        >
          <Icon n={reconnect ? "link" : "redo"} size={18} />
          {reconnect
            ? sending
              ? T("Opening…", "接続中…")
              : T("Reconnect", "再接続")
            : syncing
              ? T("Syncing…", "同期中…")
              : failed
                ? T("Retry sync", "同期を再試行")
                : T("Sync now", "今すぐ同期")}
        </button>
      </div>
      <div
        className={"plaud-result" + (reconnect || failed ? " issue" : "")}
        role="status"
        aria-atomic="true"
      >
        <Icon n={syncing ? "wave" : reconnect || failed ? "alert" : "cloudCheck"} size={22} />
        <div>
          <b>{outcome.title}</b>
          {outcome.note && !(sending && syncing) && <p>{outcome.note}</p>}
        </div>
      </div>
      <dl className="plaud-facts">
        {last != null && (
          <div>
            <dt>
              <Icon n="restore" size={19} />
              {previous ? T("Previous sync", "前回の同期") : T("Last sync", "最終同期")}
            </dt>
            <dd>
              <time dateTime={new Date(last).toISOString()}>{when(last)}</time>
            </dd>
          </div>
        )}
        <div>
          <dt>
            <Icon n={s.folderId ? "folder" : "inbox"} size={19} />
            {T("Save to", "保存先")}
          </dt>
          <dd>{folder}</dd>
        </div>
        <div>
          <dt>
            <Icon n="clock" size={19} />
            {T("Auto-sync", "自動同期")}
          </dt>
          <dd>{s.autoSync ? T("Every 15 minutes", "15 分ごと") : T("Off", "オフ")}</dd>
        </div>
      </dl>
      {!reconnect && (
        <button
          type="button"
          id={"browse-" + s.id}
          className="plaud-browse"
          onClick={browse}
          disabled={sending}
        >
          <Icon n="list" size={19} />
          {T("Browse recordings", "録音一覧を見る")}
          <Icon n="right" size={17} />
        </button>
      )}
      <ConnectionActions source={s}>
        {previous && s.lastSyncSummary && (
          <p>
            {T("Previous sync", "前回の同期")} · {when(s.lastSyncSummary.at)} ·{" "}
            {counts(s.lastSyncSummary) || T("No recordings found", "録音が見つかりません")}
          </p>
        )}
        {!syncing && (failed || reconnect) && s.lastErrorDetail && <p>{s.lastErrorDetail}</p>}
      </ConnectionActions>
      {s.audio && (
        <p className="plaud-access">
          <Icon n="shield" size={17} />
          <span>
            {session.workspace?.newRecords === "private" && session.accounts
              ? T(
                  "Private by default. Project members inherit access.",
                  "既定は非公開です。プロジェクトのアクセス権を継承します。",
                )
              : T(
                  "Workspace members may have access.",
                  "ワークスペースのメンバーが閲覧できる場合があります。",
                )}{" "}
            {T("Transcription may cost extra.", "文字起こしには追加料金がかかる場合があります。")}
          </span>
        </p>
      )}
    </div>
  );
}
