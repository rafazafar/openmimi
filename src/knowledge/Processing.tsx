import type { Command, Knowledge } from "../../shared/knowledge";
import { T, when } from "../prefs";

export function Processing({
  data,
  editable,
  busy,
  onRun,
  onRebuild,
}: {
  data: Knowledge;
  editable: boolean;
  busy: boolean;
  onRun: (command: Command) => void;
  onRebuild: () => void;
}) {
  const { total, processed, running, auto, error, runs } = data;
  const coverage =
    total > 0
      ? T(`${processed} of ${total} records processed`, `${total} 件中 ${processed} 件を処理済み`)
      : "";
  const run = runs.find((log) => !log.failed);
  return (
    <div className="knowledge-processing">
      <div className="knowledge-processing-top">
        <div role="status">
          {running && <p>{T("Updating knowledge…", "ナレッジを更新中…")}</p>}
          {coverage && <p className="meta">{coverage}</p>}
          {!running && run && (
            <p className="meta">{T(`Last updated ${when(run.at)}`, `最終更新：${when(run.at)}`)}</p>
          )}
        </div>
        {editable && (
          <div className="knowledge-controls">
            {running ? (
              <button type="button" className="button" disabled={busy} onClick={() => onRun({ op: "stop" })}>
                {auto
                  ? T("Stop and turn off auto-update", "停止して自動更新をオフにする")
                  : T("Stop update", "更新を停止")}
              </button>
            ) : (
              <button
                type="button"
                className="button"
                disabled={busy || total === 0}
                onClick={() => onRun({ op: "update" })}
              >
                {error ? T("Retry update", "更新を再試行") : T("Update from records", "記録から更新")}
              </button>
            )}
          </div>
        )}
      </div>
      {running && total > 0 && (
        <progress value={processed} max={total} aria-label={T("Records processed", "処理済みの記録数")} />
      )}
      {error && (
        <p role="alert" className="problem">
          {error === "provider_access" && editable
            ? T(
                "The AI provider denied access. Check the model and account before you retry.",
                "AI プロバイダーがアクセスを拒否しました。モデルとアカウントを確認してから再試行してください。",
              )
            : T(
                "The update did not finish. Entries from earlier updates are still available.",
                "更新が完了しませんでした。以前に更新した項目は引き続き表示されます。",
              )}
        </p>
      )}
      {editable && (
        <div className="knowledge-settings-body">
          <label className="knowledge-toggle">
            <input
              type="checkbox"
              checked={auto}
              disabled={busy}
              onChange={(e) => onRun({ op: "auto", enabled: e.target.checked })}
            />
            <span>{T("Update automatically when records change", "記録が変わったときに自動で更新")}</span>
          </label>
          <p className="hint">
            {T(
              "Only records shared with the whole project contribute. OpenMimi sends their transcripts to the configured AI provider.",
              "プロジェクト全体に共有された記録だけを処理します。対象の文字起こしを設定済みの AI プロバイダーに送信します。",
            )}
          </p>
          <button
            type="button"
            className="button"
            disabled={busy || running || total === 0}
            onClick={onRebuild}
          >
            {T("Rebuild from records", "記録から再作成")}
          </button>
          {runs.length > 0 && (
            <details className="knowledge-history">
              <summary>{T("Recent updates", "更新履歴")}</summary>
              <ul>
                {runs.slice(0, 5).map((log, index) => (
                  <li key={`${log.at}-${index}`}>
                    <p>
                      {when(log.at)} ·{" "}
                      {log.failed
                        ? T("Failed", "失敗")
                        : T(`${log.changes} changes`, `${log.changes} 件の変更`)}
                    </p>
                    <p className="meta">
                      {log.model} · {T(`Prompt ${log.prompt}`, `プロンプト ${log.prompt}`)} ·{" "}
                      {T(`${(log.ms / 1000).toFixed(1)} s`, `${(log.ms / 1000).toFixed(1)} 秒`)}
                    </p>
                    <p className="meta">
                      {T(
                        `Tokens: ${log.input.toLocaleString()} in, ${log.output.toLocaleString()} out`,
                        `トークン：入力 ${log.input.toLocaleString()}、出力 ${log.output.toLocaleString()}`,
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
