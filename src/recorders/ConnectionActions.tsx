import { manifests } from "../../shared/recorders/catalog";
import { useState, type ReactNode } from "react";
import { webhookAddress, type Connection } from "../../shared/recorders/connections";
import { ApiError } from "../api/transport";
import {
  disconnect,
  disconnectPlaudOAuth,
  issueBridge,
  revokeBridge,
  rotateWebhook,
  testConnection,
} from "../api/recorders";
import { Confirm } from "../Confirm";
import { T, when } from "../prefs";
import { useApp } from "../store";
import { Icon } from "../ui";
import { forget, scope } from "./storage";
import { ConnectionDialog } from "./ConnectionDialog";
import { Copy, feedback, Proof, useProofLifetime } from "./Proof";

function bridgeCommand(s: Connection) {
  const args = manifests[s.provider].bridgeExample?.(s.paths, !!s.options.local);
  if (!args) return "";
  return "node bridge/dist/main.js " + s.id + " " + args;
}
type Action = (active: () => boolean) => Promise<void>;
export function ConnectionActions({ source: s, children }: { source: Connection; children?: ReactNode }) {
  const { show, changed, say, session } = useApp(),
    [busy, setBusy] = useState(false);
  const begin = useProofLifetime();
  async function run(work: Action) {
    if (busy) return;
    const active = begin();
    setBusy(true);
    try {
      await work(active);
    } catch (e) {
      if (active())
        say(
          e instanceof ApiError && e.code === "stale_connection"
            ? T(
                "The connection changed. Review the refreshed settings and confirm again.",
                "接続が変更されました。更新後の設定を確認し、もう一度操作してください。",
              )
            : feedback(e),
          true,
        );
    } finally {
      changed();
      setBusy(false);
    }
  }
  const confirm = (action: string, note: string, work: Action) =>
    show(
      <Confirm action={action} title={action + " · " + s.label} onYes={() => void run(work)}>
        {note}
      </Confirm>,
    );
  const test: Action = async (active) => {
    const { checked } = await testConnection(s.id);
    if (active())
      say(
        checked === "vendor"
          ? T("Vendor connection verified.", "連携先への接続を確認しました。")
          : T(
              "Configuration verified. No device or vendor contacted.",
              "設定を確認しました。端末や連携先との通信は行っていません。",
            ),
      );
  };
  const issue: Action = async (active) => {
    const { bridgeToken } = await issueBridge(s);
    if (active()) show(<Proof secret={bridgeToken} />);
  };
  const omiUid = manifests[s.provider].webhookMode === "live" ? s.options.uid : null;
  const replace = T("Rotate token", "トークンを再発行"),
    revoke = T("Revoke token", "トークンを無効化");
  const warning = T(
    "The current bridge token will stop working immediately.",
    "現在のブリッジトークンは直ちに無効になります。",
  );
  const oauth = s.authMode === "oauth";
  const account = oauth && (s.accountId || s.accountLabel);
  const rotate = T("Rotate secret", "シークレットを再発行"),
    remove = oauth ? T("Disconnect", "接続を解除") : T("Remove recorder", "登録を解除");
  const lastAttempt = s.lastSyncSummary?.at ?? s.lastSyncAt;
  const summaryText =
    !oauth && s.lastSyncSummary
      ? T(
          `Imported ${s.lastSyncSummary.imported} · Already imported ${s.lastSyncSummary.existing}${s.lastSyncSummary.failed ? ` · Failed ${s.lastSyncSummary.failed}` : ""}`,
          `新規 ${s.lastSyncSummary.imported} 件・既存 ${s.lastSyncSummary.existing} 件${s.lastSyncSummary.failed ? `・失敗 ${s.lastSyncSummary.failed} 件` : ""}`,
        )
      : null;
  return (
    <div className="recorder-actions">
      {!oauth && (lastAttempt || summaryText) && (
        <small>
          {lastAttempt && (
            <>
              {T("Last sync", "最終同期")} {when(lastAttempt)}
            </>
          )}
          {lastAttempt && summaryText && " · "}
          {summaryText}
        </small>
      )}
      {s.hasWebhookSecret && !s.webhookUrl && (
        <p className="problem" role="status">
          {T(
            "Webhook URL unavailable. Ask the operator to check APP_URL.",
            "ウェブフック URL を表示できません。管理者に APP_URL の確認を依頼してください。",
          )}
        </p>
      )}
      {!oauth && (s.lastError || s.lastErrorDetail) && (
        <p className="problem" role="status">
          {s.lastErrorDetail || feedback(s.lastError)}
        </p>
      )}
      <details className="recorder-settings">
        <summary>
          {oauth && <Icon n="gear" size={19} />}
          {oauth ? T("Connection settings", "接続設定") : T("Settings", "設定")}
          {oauth && <Icon n="down" size={16} />}
        </summary>
        <div className="picture">
          <button
            className="button"
            disabled={busy}
            onClick={() => show(<ConnectionDialog provider={s.provider} old={s} />)}
          >
            {oauth && <Icon n="edit" />}
            {T("Edit", "編集")}
          </button>
          {s.cloud && (
            <button className="button" disabled={busy} onClick={() => void run(test)}>
              {oauth && <Icon n="link" />}
              {T("Test connection", "接続をテスト")}
            </button>
          )}
          <button
            className="button plain danger"
            disabled={busy}
            onClick={() =>
              confirm(
                remove,
                oauth
                  ? T(
                      "Imported meetings and audio stay in OpenMimi. Plaud tokens will be deleted and background syncing will stop.",
                      "取り込んだ記録と音声は OpenMimi に残ります。Plaud のトークンは削除され、自動同期は停止します。",
                    )
                  : T(
                      "Imported meetings stay. Deliveries and bridge access stop. Reconnecting can import duplicates.",
                      "取り込んだ記録は残ります。配信とブリッジの利用は停止します。再接続すると重複して取り込む場合があります。",
                    ),
                async () => {
                  if (oauth) await disconnectPlaudOAuth(s.id);
                  else await disconnect(s);
                  if (manifests[s.provider].storageFiles) {
                    await forget(scope(session.me?.id ?? "everyone", s.id)).catch(() => {});
                  }
                },
              )
            }
          >
            {remove}
          </button>
        </div>
        <details>
          <summary>
            {oauth ? T("Account details", "アカウントの詳細") : T("Advanced", "詳細設定")}
            {s.hasWebhookSecret && T(" & webhooks", "・ウェブフック")}
            {s.bridgeEligible && T(" & bridge", "・ブリッジ")}
            {oauth && <Icon n="down" size={16} />}
          </summary>
          <div className="recorder-details">
            {children}
            {account && <Copy label={T("Plaud account", "Plaud アカウント")} value={account} />}
            <Copy label={T("Connection ID", "接続 ID")} value={s.id} />
            {s.webhookUrl && (
              <>
                <Copy
                  label={T("Webhook URL", "ウェブフック URL")}
                  value={webhookAddress(s.webhookUrl, omiUid)}
                />
                {manifests[s.provider].webhookMode === "live" &&
                  ["memory", "day", "transcript", "audio"].map((event) => (
                    <Copy
                      key={event}
                      label={T(`Omi ${event} URL`, `Omi ${event} の URL`)}
                      value={
                        webhookAddress(s.webhookUrl + "/" + event, omiUid) +
                        (event === "audio"
                          ? "&sample_rate=16000"
                          : event === "transcript"
                            ? "&session_id=SESSION"
                            : "")
                      }
                    />
                  ))}
                <p>
                  {manifests[s.provider].webhookMode === "live"
                    ? T(
                        "Send the secret in X-OpenMimi-Webhook-Token. Arm live input first and replace SESSION with its session ID.",
                        "X-OpenMimi-Webhook-Token にシークレットを設定します。ライブ入力は先に開始し、SESSION をセッション ID に置き換えます。",
                      )
                    : T(
                        "Sign the raw body using X-HeyPocket-Timestamp and X-HeyPocket-Signature.",
                        "X-HeyPocket-Timestamp と X-HeyPocket-Signature で本文に署名します。",
                      )}
                </p>
                <small>
                  {T(
                    "Use public HTTPS. If your vendor can’t set the proof, use an authenticated relay or turn off webhooks.",
                    "公開 HTTPS が必要です。連携先が認証情報を設定できない場合は認証付きリレーを使用するかウェブフックを無効にしてください。",
                  )}
                </small>
              </>
            )}
            {s.hasWebhookSecret && (
              <div className="picture">
                <small>{T("Secret saved", "シークレット保存済み")} ••••••••</small>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    confirm(
                      rotate,
                      T(
                        "The previous secret will work for five more minutes. Older secrets expire immediately.",
                        "直前のシークレットは 5 分間有効です。それ以前のものは直ちに無効になります。",
                      ),
                      async (active) => {
                        const next = await rotateWebhook(s);
                        if (active())
                          show(<Proof secret={next.webhookSecret} url={next.webhookUrl} omiUid={omiUid} />);
                      },
                    )
                  }
                >
                  {rotate}
                </button>
              </div>
            )}
            {s.bridgeEligible && (
              <>
                <Copy label={T("Bridge command", "ブリッジコマンド")} value={bridgeCommand(s)} />
                <small>
                  {T(
                    "Set OPENMIMI_URL and OPENMIMI_BRIDGE_TOKEN privately. The token allows imports and audio attachments here.",
                    "OPENMIMI_URL と OPENMIMI_BRIDGE_TOKEN を安全に設定してください。トークンでこの接続に取り込み・音声追加ができます。",
                  )}
                </small>
                {s.hasBridgeToken && (
                  <small>
                    {T("Token issued", "トークン発行")} {when(s.bridgeTokenCreatedAt!)} · ••••••••
                  </small>
                )}
                <div className="picture">
                  {s.hasBridgeToken ? (
                    <>
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() => confirm(replace, warning, issue)}
                      >
                        {replace}
                      </button>
                      <button
                        className="button danger"
                        disabled={busy}
                        onClick={() => confirm(revoke, warning, () => revokeBridge(s))}
                      >
                        {revoke}
                      </button>
                    </>
                  ) : (
                    <button className="button" disabled={busy} onClick={() => void run(issue)}>
                      {T("Generate bridge token", "ブリッジトークンを発行")}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </details>
      </details>
    </div>
  );
}
