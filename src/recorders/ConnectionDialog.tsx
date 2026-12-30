import { flushSync } from "react-dom";
import { lazy, Suspense, useLayoutEffect, useState, type ComponentProps } from "react";
import { catalog, manifests } from "../../shared/recorders/catalog";
import { toolFields, type Connection, type Options } from "../../shared/recorders/connections";
import type { Provider, NormalizedRecording } from "../../shared/recorders/types";
import { folderPath } from "../../shared/library";
import { createConnection, editConnection, sendRecording, startPlaudOAuth } from "../api/recorders";
import { inOrder } from "../New";
import { T } from "../prefs";
import { Row } from "../SettingsControls";
import { useApp } from "../store";
import { Checkbox, Dialog, Select, Icon } from "../ui";
import { names } from "./families";
import { complete, initial, patch, payload, visible, type Draft } from "./form";
import { feedback, Proof, useProofLifetime } from "./Proof";

import { Device } from "./icons";
import { available, type Method, methods } from "./MethodPicker";
import type { Phase } from "./DeviceImport";

const DeviceImport = lazy(async () => ({ default: (await import("./DeviceImport")).DeviceImport }));
export const sharedWarning = () =>
  T(
    "Anyone with the shared password can use, change or remove saved recorders.",
    "共通パスワードを知っている人は誰でもこの接続を利用・変更・解除できます。",
  );
type Props = { provider: Provider } & (
  | { old: Connection; method?: never; onCreated?: never; back?: never; onLock?: never }
  | { old?: never; method: Method; onCreated(id: string): void; back(): void; onLock(locked: boolean): void }
);

// New recorders use the setup pane. Editing a saved connection stays in a dialog.
function Frame({ inline, ...props }: ComponentProps<typeof Dialog> & { inline: boolean }) {
  if (!inline) return <Dialog {...props} />;
  return (
    <form
      className="recorder-setup"
      aria-label={props.title}
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit?.();
      }}
    >
      {props.children}
      <footer>{props.actions}</footer>
    </form>
  );
}

export function ConnectionDialog({ provider, old, method, onCreated, back, onLock }: Props) {
  const { session, folders, show, changed, say } = useApp();
  const [draft, set] = useState(() =>
      method ? { ...initial(provider), paths: [method] } : initial(provider, old),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [pending, setPending] = useState<NormalizedRecording>();
  const [target, setTarget] = useState<Connection>();
  const live = method === "omi-gatt";
  const locked = busy || phase !== "idle";
  const o = draft.options,
    v = visible(draft),
    name = names[provider];
  const oauthCreate = !old && v.oauth;
  const oauthEdit = !!old && draft.authMode === "oauth";
  const update = (fields: Partial<Draft>) => set({ ...draft, ...fields });
  const option = (fields: Partial<Options>) => update({ options: { ...o, ...fields } });
  const paths = catalog.filter(
    (p) => p.provider === provider && p.state !== "stub" && (available(p.id) || old?.paths.includes(p.id)),
  );
  const targets = inOrder(folders ?? []).filter(
    ({ f }) => f.level === 2 && f.ownerId === (session.accounts ? session.me!.id : null),
  );
  const unavailable = !!o.folderId && !targets.some(({ f }) => f.id === o.folderId);
  const valid = !busy && complete(draft) && !unavailable;
  const oauthReady = !busy && !!draft.label.trim() && !unavailable;
  const begin = useProofLifetime();
  useLayoutEffect(() => {
    onLock?.(locked || !!pending);
    return () => onLock?.(false);
  }, [locked, pending, onLock]);
  const close = () => (old ? show(null) : back());
  const [title, hint] = method ? methods()[method] : [];
  async function beginOAuth(connectionId?: string) {
    if (!oauthReady) return;
    setBusy(true);
    setError("");
    try {
      const { authorizeUrl } = await startPlaudOAuth({
        connectionId,
        label: draft.label.trim(),
        folderId: o.folderId,
        autoSync: draft.autoSync,
        syncOptions: draft.syncOptions,
      });
      // Release the unsaved-recording warning before leaving for Plaud.
      flushSync(() => setBusy(false));
      window.location.assign(authorizeUrl);
    } catch (e) {
      setError(feedback(e));
      setBusy(false);
    }
  }
  // A cancelled picker or an empty recording must never create a saved recorder.
  async function importLive(record: NormalizedRecording) {
    const active = begin();
    try {
      const connection = target ?? (await createConnection(payload(draft))).connection;
      if (!active()) throw new Error();
      setTarget(connection);
      const result = await sendRecording(connection, record, () => {});
      if (active()) {
        onCreated?.(connection.id);
        say(
          result.status === "existing"
            ? T("Already imported", "取り込み済み")
            : T("Recording imported", "録音を取り込みました"),
        );
        show(null);
      }
      return result;
    } catch (e) {
      if (active()) {
        setPhase("idle");
        setPending(record);
        setError(
          T(
            "Import failed. Your recording is still here. Try again before closing.",
            "取り込みに失敗しました。録音は保持されています。閉じる前に再試行してください。",
          ),
        );
        changed();
      }
      throw e;
    }
  }
  async function submit() {
    if (!valid || live) return;
    const active = begin();
    setBusy(true);
    try {
      const saved = old
        ? await editConnection(old.id, patch(draft, old.revision))
        : await createConnection(payload(draft));
      if (!active()) return;
      onCreated?.(saved.connection.id);
      show(
        saved.webhookSecret ? (
          <Proof
            secret={saved.webhookSecret}
            url={saved.webhookUrl}
            omiUid={manifests[provider].webhookMode === "live" ? saved.connection.options.uid : null}
          />
        ) : null,
      );
    } catch (e) {
      setError(feedback(e));
      setBusy(false);
    } finally {
      changed();
    }
  }
  const field = (k: "uid" | "organization" | "firmware" | "endpoint", label: string, example?: string) => (
    <label className="field">
      <span>{label}</span>
      <input
        value={o[k] ?? ""}
        placeholder={example}
        onChange={(e) => option({ [k]: e.target.value || null })}
      />
    </label>
  );
  const check = (k: "local" | "experimental" | "unofficial", label: string) => (
    <label className="inline-check">
      <Checkbox label={label} on={o[k]} onChange={(on) => option({ [k]: on })} />
      {label}
    </label>
  );
  return (
    <Frame
      inline={!old}
      wide={!!old || v.essential}
      dismissible={!locked}
      title={old ? T(`Edit ${name}`, `${name} の接続を編集`) : name}
      onClose={close}
      onSubmit={() => void submit()}
      actions={
        pending ? (
          <>
            <button
              type="button"
              className="button plain danger"
              disabled={locked}
              onClick={() => {
                if (window.confirm(T("Discard this recording?", "録音を破棄しますか？"))) close();
              }}
            >
              {T("Discard", "破棄")}
            </button>
            <button
              type="button"
              className="button primary"
              disabled={locked}
              onClick={async () => {
                setBusy(true);
                try {
                  await importLive(pending);
                  changed();
                } catch {
                  setBusy(false);
                }
              }}
            >
              {busy ? T("Importing…", "取り込み中…") : T("Retry import", "取り込みを再試行")}
            </button>
          </>
        ) : (
          <>
            {phase === "idle" && (
              <button className="button plain" type="button" disabled={locked} onClick={close}>
                {old ? (
                  T("Cancel", "キャンセル")
                ) : (
                  <>
                    <Icon n="left" size={14} />
                    {T("Back", "戻る")}
                  </>
                )}
              </button>
            )}
            {live && (
              <Suspense fallback={<span className="spin" />}>
                <DeviceImport
                  path="omi-gatt"
                  disabled={!valid}
                  unofficial={false}
                  experimental={false}
                  onPhase={setPhase}
                  upload={importLive}
                />
              </Suspense>
            )}
            {!live && oauthCreate && (
              <button
                type="button"
                className="button primary"
                disabled={!oauthReady}
                onClick={() => void beginOAuth()}
              >
                <Icon n="cloud" size={17} />
                {busy
                  ? T("Redirecting to Plaud…", "Plaud へ移動中…")
                  : T("Sign in with Plaud", "Plaud でサインイン")}
              </button>
            )}
            {!live && !oauthCreate && (
              <button className="button primary" disabled={!valid}>
                {busy
                  ? T("Saving…", "保存中…")
                  : old
                    ? T("Save changes", "変更を保存")
                    : T("Save settings", "設定を保存")}
              </button>
            )}
          </>
        )
      }
    >
      {live && ((phase !== "idle" && phase !== "review") || pending) ? (
        <div className="omi-session">
          <Device provider="omi" />
          {draft.label !== name && <h3>{draft.label}</h3>}
          {phase === "live" && (
            <p>
              {T(
                "Keep your Omi nearby and leave this window open.",
                "Omi を近くに置き、この画面を開いたままにしてください。",
              )}
            </p>
          )}
        </div>
      ) : (
        <div className="recorder-form apps" inert={locked && phase !== "review"}>
          {!old && (
            <div className="method-instructions">
              <Device provider={provider} />
              <h3>
                {phase === "review"
                  ? T("Where should we save your recording?", "録音の保存先を選択してください")
                  : title}
              </h3>
              {phase !== "review" && <p>{hint}</p>}
            </div>
          )}
          {(!live || phase === "review") && (
            <div className="pair">
              <label className="field">
                <span>{T("Connection name", "接続名")}</span>
                <input
                  value={draft.label}
                  maxLength={100}
                  onChange={(e) => update({ label: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{T("Save to", "保存先")}</span>
                <Select
                  value={o.folderId ?? ""}
                  onChange={(id) => option({ folderId: id || null })}
                  options={[
                    ["", T("Unassigned", "未分類")],
                    ...(unavailable
                      ? [
                          [
                            o.folderId!,
                            T("Unavailable · choose again", "利用不可・選び直してください"),
                          ] as const,
                        ]
                      : []),
                    ...targets.map(
                      ({ f }) =>
                        [
                          f.id,
                          folderPath(folders!, f.id)
                            .map((p) => p.name)
                            .join(" / "),
                        ] as const,
                    ),
                  ]}
                />
              </label>
            </div>
          )}
          <small>
            {T(
              "Project and workspace settings control who can see recordings. Transcription may cost extra.",
              "記録はプロジェクトのアクセス権とワークスペースの既定設定を継承します。音声のみの場合は文字起こしが始まり、料金が発生する場合があります。",
            )}
          </small>
          {(oauthCreate || oauthEdit) && (
            <div className="plaud-oauth-options">
              <label className="inline-check">
                <Checkbox
                  label={T("Auto-sync every 15 minutes", "15 分ごとに自動同期")}
                  on={draft.autoSync}
                  onChange={(autoSync) => update({ autoSync })}
                />
                {T("Auto-sync every 15 minutes", "15 分ごとに自動同期")}
              </label>
              <label className="field">
                <span>{T("Initial sync range", "初回同期の範囲")}</span>
                <Select
                  value={String(draft.syncOptions.initialLookbackDays)}
                  onChange={(days) =>
                    update({
                      syncOptions: { ...draft.syncOptions, initialLookbackDays: Number(days) },
                    })
                  }
                  options={[
                    ["7", T("Last 7 days", "直近 7 日間")],
                    ["30", T("Last 30 days", "直近 30 日間")],
                    ["90", T("Last 90 days", "直近 90 日間")],
                    ["365", T("Last 365 days", "直近 365 日間")],
                  ]}
                />
              </label>
              <label className="inline-check">
                <Checkbox
                  label={T("Always transcribe audio with OpenMimi", "音声は常に OpenMimi で文字起こし")}
                  on={draft.syncOptions.preferOpenMimiTranscription}
                  onChange={(preferOpenMimiTranscription) =>
                    update({
                      syncOptions: { ...draft.syncOptions, preferOpenMimiTranscription },
                    })
                  }
                />
                {T("Always transcribe audio with OpenMimi", "音声は常に OpenMimi で文字起こし")}
              </label>
            </div>
          )}
          {oauthEdit && old.status === "needs_reconnect" && (
            <div className="notice bad">
              <p>
                {T(
                  "Your Plaud session expired. Reconnect to resume automatic syncing.",
                  "Plaud のセッションが期限切れです。自動同期を再開するには再接続してください。",
                )}
              </p>
              <button
                type="button"
                className="button primary"
                disabled={!oauthReady}
                onClick={() => void beginOAuth(old.id)}
              >
                {T("Reconnect Plaud", "Plaud を再接続")}
              </button>
            </div>
          )}
          {oauthCreate && (
            <div className="plaud-checklist">
              <b>{T("Before you sign in", "サインイン前の確認")}</b>
              <ul>
                <li>
                  {T(
                    "Link your recorder in the Plaud mobile app. Sign in here with the same personal account.",
                    "Plaud モバイルアプリでレコーダーを登録し、同じ個人アカウントでサインインしてください。",
                  )}
                </li>
                <li>
                  {T(
                    "Turn on Private Cloud Sync in the Plaud app (included in the free Starter plan).",
                    "Plaud アプリで「プライベートクラウド同期」をオンにしてください（無料 Starter プランでも利用可能です）。",
                  )}
                </li>
                <li>
                  {T(
                    "Approve access in Plaud. OpenMimi then imports available recordings automatically.",
                    "Plaud でアクセスを許可すると、OpenMimi が利用可能な録音を自動で取り込みます。",
                  )}
                </li>
                <li>
                  {T(
                    "Plaud’s official MCP server (mcp.plaud.ai) routes requests through Plaud’s US cloud before OpenMimi downloads audio to your workspace.",
                    "Plaud 公式 MCP サーバー（mcp.plaud.ai）は Plaud の米国クラウドを経由し、その後 OpenMimi が音声をワークスペースへ直接取り込みます。",
                  )}
                </li>
              </ul>
            </div>
          )}
          {old && !oauthEdit && paths.length > 1 && (
            <fieldset>
              <legend>{T("Connection methods", "接続方法")}</legend>
              {paths.map((p) => (
                <label className="inline-check" key={p.id}>
                  <Checkbox
                    label={p.name}
                    on={draft.paths.includes(p.id)}
                    onChange={(on) => {
                      const paths = on ? [...draft.paths, p.id] : draft.paths.filter((id) => id !== p.id);
                      update({ paths, ...(!visible({ ...draft, paths }).auth ? { token: "" } : {}) });
                    }}
                  />
                  {p.name}
                  {p.unofficial && <small>{T("Unofficial", "非公式")}</small>}
                </label>
              ))}
            </fieldset>
          )}
          {oauthCreate ? (
            <details className="plaud-manual-fallback">
              <summary>{T("Advanced: Manual MCP Token", "詳細設定：手動 MCP トークン")}</summary>
              <div className="plaud-manual-body">
                {v.auth && (
                  <label className="field">
                    <span>{T("API key or access token", "API キーまたはアクセストークン")}</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      spellCheck={false}
                      maxLength={16384}
                      value={draft.token}
                      placeholder={T("Paste your key here", "キーを貼り付けます")}
                      onChange={(e) => update({ token: e.target.value, clear: false })}
                    />
                  </label>
                )}
                {v.dual &&
                  check(
                    "local",
                    T(
                      "Allow local MCP bridge imports (no hosted token needed)",
                      "ローカル MCP ブリッジから取り込む（ホスト用トークン不要）",
                    ),
                  )}
                <button type="submit" className="button" disabled={!valid}>
                  {busy ? T("Saving…", "保存中…") : T("Save manual token", "手動トークンを保存")}
                </button>
              </div>
            </details>
          ) : (
            <>
              {v.dual && !oauthEdit && (
                <details open={o.local}>
                  <summary>{T("Local tools", "ローカルツール")}</summary>
                  {check(
                    "local",
                    T(
                      "Allow local MCP bridge imports (no hosted token needed)",
                      "ローカル MCP ブリッジから取り込む（ホスト用トークン不要）",
                    ),
                  )}
                </details>
              )}
              {v.auth && (
                <label className="field">
                  <span>{T("API key or access token", "API キーまたはアクセストークン")}</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    spellCheck={false}
                    maxLength={16384}
                    value={draft.token}
                    placeholder={
                      draft.saved && !draft.clear
                        ? T("•••••••• Saved · leave blank to keep", "•••••••• 保存済み・空欄で維持")
                        : T("Paste your key here", "キーを貼り付けます")
                    }
                    onChange={(e) => update({ token: e.target.value, clear: false })}
                  />
                </label>
              )}
            </>
          )}
          {!oauthEdit &&
            draft.saved &&
            !draft.token &&
            (v.auth ? (
              <Row
                name={T("Saved credential", "保存した認証情報")}
                hint={T(
                  "Remove the hosted method or switch to local access before clearing. To remove the last method, disconnect.",
                  "削除するにはホスト型の選択を外すかローカルに切り替えます。最後の接続方法を削除する場合は接続を解除してください。",
                )}
              >
                <button type="button" className="button" onClick={() => update({ clear: !draft.clear })}>
                  {draft.clear ? T("Undo clear", "削除を取消") : T("Clear", "削除")}
                </button>
              </Row>
            ) : (
              <p className="notice">
                {T("Saving will remove the stored credential.", "保存すると認証情報が削除されます。")}
              </p>
            ))}
          {v.endpoint && (
            <>
              {field(
                "endpoint",
                T("Public HTTPS MCP endpoint", "公開 HTTPS MCP エンドポイント"),
                "https://…",
              )}
              <small>
                {T(
                  "Use a trusted service URL without secrets. Changing the URL or tool mappings requires a new token.",
                  "秘密情報を含まない信頼できる URL を使います。URL やツール設定の変更には新しいトークンが必要です。",
                )}
              </small>
            </>
          )}
          {v.essential && (
            <div className="pair">
              {toolFields.map((key) => (
                <label className="field" key={key}>
                  <span>
                    {key}{" "}
                    {key === "list" || key === "detail"
                      ? T("(required)", "（必須）")
                      : T("(optional)", "（任意）")}
                  </span>
                  <input
                    value={o.tools?.[key] ?? ""}
                    onChange={(e) => {
                      const tools = { ...{ list: "", detail: "" }, ...o.tools, [key]: e.target.value };
                      if (!e.target.value && key !== "list" && key !== "detail") delete tools[key];
                      option({ tools });
                    }}
                  />
                </label>
              ))}
            </div>
          )}
          {v.push && (
            <div className="pair">
              {field("uid", T("Vendor user ID", "連携先のユーザー ID"))}
              {manifests[provider].webhookMode === "organization" &&
                field("organization", T("Organization ID (optional)", "組織 ID（任意）"))}
            </div>
          )}
          {old?.hasWebhookSecret &&
            (!v.push || old.options.uid !== o.uid || old.options.organization !== o.organization) && (
              <p className="notice">
                {T(
                  "This change immediately disables the current webhook URL and secret.",
                  "現在のウェブフック URL とシークレットは直ちに無効になります。",
                )}
              </p>
            )}
          {v.pocket && (
            <details>
              <summary>{T("Advanced", "詳細設定")}</summary>
              <label className="field">
                <span>
                  {T(
                    "Trusted audio hosts, comma separated (optional)",
                    "信頼する音声ホストをカンマ区切りで入力（任意）",
                  )}
                </span>
                <input
                  placeholder="cdn.example.com"
                  value={draft.hosts}
                  onChange={(e) => update({ hosts: e.target.value })}
                />
              </label>
            </details>
          )}
          {v.libre && (
            <p>
              {T(
                "After saving, select the recording date and the session key file. The key stays on this device.",
                "保存後に録音日とセッションキーファイルを選択してください。キーは送信されません。",
              )}
            </p>
          )}
          {v.doway && (
            <label className="inline-check">
              <Checkbox
                label={T("Allow experimental Bluetooth access", "試験運用中の Bluetooth 接続を許可")}
                on={o.unofficial && o.experimental}
                onChange={(on) => option({ unofficial: on, experimental: on })}
              />
              {T(
                "I agree to use the unofficial, experimental Bluetooth interface.",
                "非公式の Bluetooth 接続機能（試験運用中）の使用に同意します。",
              )}
            </label>
          )}
          {(v.libre || v.dock) && (
            <>
              <div className="pair">
                {v.dock && (
                  <label className="field">
                    <span>{T("Model", "機種")}</span>
                    <Select
                      value={o.model ?? ""}
                      options={[
                        ["", T("Choose…", "選択…")],
                        ["H1E", "H1E"],
                        ["P1", "P1"],
                      ]}
                      onChange={(model) => option({ model, firmware: null })}
                    />
                  </label>
                )}
                {field(
                  "firmware",
                  T("Firmware version", "ファームウェアバージョン"),
                  v.libre ? "1.8.9" : o.model === "P1" ? "1.2.26 / 1.4.x" : "6.2.5 / 6.3.0",
                )}
              </div>
              {check(
                "unofficial",
                T("I agree to use an unofficial interface.", "非公式の接続方法の使用に同意します。"),
              )}
              {v.dock &&
                check(
                  "experimental",
                  T("I accept experimental USB access.", "実験的な USB 接続に同意します。"),
                )}
            </>
          )}
          {old?.hasBridgeToken && (
            <small>
              {T(
                "Changing the folder or local methods revokes the bridge token.",
                "フォルダやローカル接続方法の変更でブリッジトークンは無効になります。",
              )}
            </small>
          )}
          {!session.accounts && <p className="notice">{sharedWarning()}</p>}
        </div>
      )}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
    </Frame>
  );
}
