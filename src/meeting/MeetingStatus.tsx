import { Failed } from "../AsyncState";
import { botError, StopBot } from "../Runners";
import { useEffect, useRef, useState } from "react";
import { isWorking, type Meeting } from "../../shared/meetings";
import { meetingsApi } from "../api/meetings";
import { minutesApi } from "../api/minutes";
import { useLibraryActions } from "../library/useLibraryActions";
import { RetryMeet } from "../recording/LinkDialog";
import { said, T } from "../prefs";
import { useApp } from "../store";
import { go, Icon } from "../ui";
import type { MeetingState } from "./useMeeting";

function failureHint(error: string): string {
  const lower = error.toLowerCase();
  if (/429|quota|allowance|neuron|rate.?limit|billing/.test(lower))
    return T(
      "The configured AI provider hit a quota or rate limit. Check billing or switch providers in AI settings.",
      "設定中の AI プロバイダーが上限に達しました。課金状況を確認するか、AI 設定でプロバイダーを切り替えてください。",
    );
  if (/401|403|unauthor|api.?key|forbidden/.test(lower))
    return T(
      "The provider rejected the credentials. Verify the API key in AI settings.",
      "プロバイダー認証に失敗しました。AI 設定で API キーを確認してください。",
    );
  return "";
}

function PipelineBar({
  status,
  summaries,
  notify,
  onNotify,
}: {
  status: Meeting["status"];
  summaries: boolean;
  notify: boolean;
  onNotify: () => void;
}) {
  const steps = [
    { id: "uploading", label: T("Upload", "アップロード") },
    { id: "transcribing", label: T("Transcribe", "文字起こし") },
    ...(summaries ? [{ id: "summarizing", label: T("Minutes", "議事録") }] : []),
  ];
  const current = Math.max(
    0,
    steps.findIndex((s) => s.id === status),
  );
  const canNotify = typeof Notification !== "undefined" && Notification.permission !== "denied";
  return (
    <div className="pipeline" role="status" aria-label={T("Processing progress", "処理状況")}>
      <ol>
        {steps.map((step, i) => {
          const state = i < current ? "done" : i === current ? "active" : "todo";
          return (
            <li key={step.id} className={state}>
              {state === "done" ? (
                <Icon n="check" size={14} />
              ) : state === "active" ? (
                <span className="spin" aria-hidden="true" />
              ) : (
                <span className="dot" aria-hidden="true" />
              )}
              <span>{step.label}</span>
            </li>
          );
        })}
      </ol>
      {canNotify && status !== "uploading" && (
        <button
          type="button"
          className={`button small ${notify ? "primary" : ""}`}
          aria-pressed={notify}
          onClick={onNotify}
        >
          {notify ? T("Will notify when ready", "完了時に通知") : T("Notify when ready", "完了したら通知")}
        </button>
      )}
    </div>
  );
}

function StuckUploadNotice({
  m,
  rescued,
  edits,
  onResume,
  onDelete,
}: {
  m: Meeting;
  rescued: import("../recorder").Saved[];
  edits: boolean;
  onResume: (saved: import("../recorder").Saved) => Promise<void>;
  onDelete: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const match =
    rescued.find((r) => (r.name && r.name === m.name) || Math.abs(r.startedAt - m.createdAt) < 10 * 60_000) ??
    rescued[0];
  return (
    <div className="notice">
      <Icon n="cloud" />
      <p>
        {match
          ? T(
              "This upload did not finish, and an unsaved local recording was found on this device.",
              "アップロードが完了していません。この端末に未送信のローカル録音が見つかりました。",
            )
          : T(
              "This recording has not finished uploading. If it is not uploading in another tab, delete it and try again.",
              "この録音のアップロードは完了していません。別のタブでアップロード中でなければ、削除してやり直してください。",
            )}
      </p>
      <div className="notice-actions">
        {match && (
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onResume(match);
              } finally {
                setBusy(false);
              }
            }}
          >
            {T("Resume local recording", "ローカル録音をアップロード")}
          </button>
        )}
        {edits && (
          <button type="button" className="button" disabled={busy} onClick={onDelete}>
            {T("Delete", "削除")}
          </button>
        )}
      </div>
    </div>
  );
}

export function MeetingStatus({ meeting }: { meeting: MeetingState }) {
  const { session, say, rescued, sendSaved } = useApp();
  const actions = useLibraryActions();
  const { id, m, problem, retry, change, edits, working, hasText, kept } = meeting;
  const [notifyReady, setNotifyReady] = useState(false);
  const wasWorking = useRef(false);
  useEffect(() => {
    if (wasWorking.current && !working && m && notifyReady && typeof Notification !== "undefined") {
      setNotifyReady(false);
      if (Notification.permission === "granted")
        new Notification(m.name, {
          body:
            m.status === "failed"
              ? T(
                  "Processing failed. Open the meeting to retry.",
                  "処理に失敗しました。開いて再試行してください。",
                )
              : T("Transcript and minutes are ready.", "文字起こしと議事録の準備ができました。"),
        });
    }
    wasWorking.current = working;
  }, [working, m, notifyReady]);
  return (
    <>
      {problem && <Failed text={problem} retry={retry} />}
      {m?.error && (
        <div className="notice bad" role="alert">
          <Icon n="alert" />
          <p>
            {botError(m.error) ?? said(m.error)}
            {failureHint(m.error) && <small className="error-hint"> {failureHint(m.error)}</small>}
          </p>
          <div className="notice-actions">
            {m.retryMeetUrl && !m.bot && (
              <RetryMeet url={m.retryMeetUrl} folder={m.folderId} language={m.language} />
            )}
            {edits && !working && !hasText && (kept || m.link) && (
              <button
                type="button"
                className="button primary"
                onClick={() => void change(meetingsApi.transcribe(id, m.language))}
              >
                {T("Retry transcription", "文字起こしを再試行")}
              </button>
            )}
            {edits && !working && hasText && !m.summary && session.summaries && (
              <button
                type="button"
                className="button primary"
                onClick={() =>
                  void change(minutesApi.summarize(id, { language: m.minutesLanguage, template: m.template }))
                }
              >
                {T("Retry minutes", "議事録を再試行")}
              </button>
            )}
            {session.admin && !botError(m.error) && (
              <button type="button" className="button" onClick={() => go("/settings/ai")}>
                {T("AI settings", "AI 設定")}
              </button>
            )}
          </div>
        </div>
      )}
      {m && (m.status === "uploading" || isWorking(m.status)) && !m.bot && (
        <PipelineBar
          status={m.status}
          summaries={session.summaries}
          notify={notifyReady}
          onNotify={async () => {
            if (notifyReady) return setNotifyReady(false);
            if (typeof Notification === "undefined") return;
            const perm =
              Notification.permission === "granted"
                ? "granted"
                : await Notification.requestPermission().catch(() => "denied" as const);
            if (perm === "granted") {
              setNotifyReady(true);
              say(T("We will notify you when this meeting is ready.", "処理が完了したら通知します。"));
            } else {
              say(
                T(
                  "Browser notifications are blocked for this site.",
                  "このサイトの通知がブロックされています。",
                ),
                true,
              );
            }
          }}
        />
      )}
      {m?.bot ? (
        <StopBot id={m.id} phase={m.bot} owner={!session.accounts || session.me?.id === m.ownerId} />
      ) : (
        m?.status === "uploading" && (
          <StuckUploadNotice
            m={m}
            rescued={rescued}
            edits={Boolean(edits)}
            onResume={async (saved) => {
              await sendSaved(saved);
              if (edits) await meetingsApi.remove(m.id).catch(() => undefined);
            }}
            onDelete={() => void actions.remove([m])}
          />
        )
      )}
    </>
  );
}
