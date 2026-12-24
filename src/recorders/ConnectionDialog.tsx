import { useState } from "react";
import { catalog } from "../../shared/recorders/catalog";
import { credentialKeys, toolFields, type Connection, type Options } from "../../shared/recorders/connections";
import type { Provider } from "../../shared/recorders/types";
import { folderPath } from "../../shared/types";
import { createConnection, editConnection } from "../api";
import { inOrder } from "../New";
import { T } from "../prefs";
import { Row } from "../Settings";
import { useApp } from "../store";
import { Checkbox, Dialog, Select } from "../ui";
import { names } from "./families";
import { complete, initial, patch, payload, visible, type Draft } from "./form";
import { feedback, Proof, useProofLifetime } from "./Proof";

function help(provider: Provider) {
  switch (provider) {
    case "pocket": return T("Create a key in Pocket Settings → Developer → API keys. For webhooks, enter the user ID and optional organization ID from your webhook setup.", "Pocket の「設定」→「開発者」→「API キー」でキーを作成します。ウェブフックにはユーザー ID と、必要に応じて組織 ID を入力します。");
    case "omi": return T("Create an API key in Omi’s developer settings. Use your integration UID for webhooks. With Bluetooth, Connect starts capture and Stop and import uploads a WAV.", "Omi の開発者設定で API キーを作成します。ウェブフックには Omi 連携の UID を使います。Bluetooth では接続すると録音が始まり、停止して取り込むと WAV をアップロードします。");
    case "plaud": return T("Enable Cloud Sync and use the OAuth access token issued for Plaud MCP. If you can’t export it, sign in to the local MCP tool and use the bridge. Use Plaud CLI for audio.", "クラウド同期を有効にし、Plaud MCP 用の OAuth アクセストークンを入力します。取得できない場合はローカルの MCP ツールにログインし、ブリッジを使います。音声には Plaud CLI を使います。");
    case "essential": return T("Copy the HTTPS URL and bearer token from Essential’s MCP setup. Enter the read tool names shown for your account.", "Essential の MCP 設定から HTTPS URL とトークンをコピーし、アカウントに表示される読み取りツール名を入力します。");
    case "onemira": return T("Select an OKF Markdown file and optional matching WAV, or use the local MCP bridge. For hosted MCP, get the URL and token from your server settings.", "OKF の Markdown と同名の WAV（任意）を選ぶか、ローカル MCP ブリッジを使います。ホスト型 MCP の URL とトークンはサーバー設定で確認します。");
    case "clip": return T("Connect by USB and select a recording from the mounted drive after setup.", "設定後、USB で接続し、表示されたドライブから録音ファイルを選びます。");
    case "hidock": return T("Check the model and firmware, close companion apps and opt in to both unofficial and experimental USB access.", "機種とファームウェアを確認し、専用アプリを閉じて、非公式接続と実験的な USB 機能の両方に同意してください。");
  }
}
export const sharedWarning = () => T("Anyone with the shared password can use, edit or disconnect these connections.", "共通パスワードを知っている人は誰でもこの接続を利用・変更・解除できます。");
type Props = { provider: Provider; old?: Connection; onCreated?(id: string): void };
export function ConnectionDialog({ provider, old, onCreated }: Props) {
  const { session, folders, show, changed } = useApp();
  const [draft, set] = useState(() => initial(provider, old)), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const o = draft.options, v = visible(draft), name = names[provider];
  const update = (fields: Partial<Draft>) => set({ ...draft, ...fields });
  const option = (fields: Partial<Options>) => update({ options: { ...o, ...fields } });
  const paths = catalog.filter((p) => p.provider === provider && p.state !== "stub");
  const targets = inOrder(folders ?? []).filter(({ f }) => f.level === 2 && f.ownerId === (session.accounts ? session.me!.id : null));
  const unavailable = !!o.folderId && !targets.some(({ f }) => f.id === o.folderId);
  const valid = !busy && complete(draft) && !unavailable;
  const begin = useProofLifetime();
  const close = () => show(null);
  async function submit() {
    if (!valid) return;
    const active = begin();
    setBusy(true);
    try {
      const saved = old ? await editConnection(old.id, patch(draft, old.revision)) : await createConnection(payload(draft));
      if (!active()) return;
      onCreated?.(saved.connection.id);
      show(saved.webhookSecret ? <Proof secret={saved.webhookSecret} url={saved.webhookUrl} omiUid={provider === "omi" ? saved.connection.options.uid : null} /> : null);
    } catch (e) {
      setError(feedback(e));
      setBusy(false);
    } finally { changed(); }
  }
  const field = (k: "uid" | "organization" | "firmware" | "endpoint", label: string, example?: string) => <label className="field"><span>{label}</span>
    <input value={o[k] ?? ""} placeholder={example} onChange={(e) => option({ [k]: e.target.value || null })} /></label>;
  const check = (k: "local" | "experimental" | "unofficial", label: string) => <label className="inline-check"><Checkbox label={label} on={o[k]} onChange={(on) => option({ [k]: on })} />{label}</label>;
  return <Dialog wide dismissible={!busy} title={old ? T(`Edit ${name}`, `${name} の接続を編集`) : T(`Connect ${name}`, `${name} を接続`)} onClose={close} onSubmit={() => void submit()}
    actions={<><button className="button" type="button" disabled={busy} onClick={close}>{T("Cancel", "キャンセル")}</button>
      <button className="button primary" disabled={!valid}>{busy ? T("Saving…", "保存中…") : old ? T("Save changes", "変更を保存") : T("Connect", "接続")}</button></>}>
    <div className="recorder-form apps" inert={busy}>
      <p>{help(provider)}</p>
      <div className="pair">
        <label className="field"><span>{T("Connection name", "接続名")}</span><input value={draft.label} maxLength={100} onChange={(e) => update({ label: e.target.value })} /></label>
        <label className="field"><span>{T("Save to", "保存先")}</span><Select value={o.folderId ?? ""} onChange={(id) => option({ folderId: id || null })}
          options={[["", T("Unassigned", "未分類")], ...(unavailable ? [[o.folderId!, T("Unavailable · choose again", "利用不可・選び直してください")] as const] : []),
            ...targets.map(({ f }) => [f.id, folderPath(folders!, f.id).map((p) => p.name).join(" / ")] as const)]} /></label>
      </div>
      <small>{T("Meetings inherit project access and workspace defaults. Audio alone starts transcription and may incur charges.", "記録はプロジェクトのアクセス権とワークスペースの既定設定を継承します。音声のみの場合は文字起こしが始まり、料金が発生する場合があります。")}</small>
      {paths.length > 1 && <fieldset><legend>{T("Connection methods", "接続方法")}</legend>
        {paths.map((p) => <label className="inline-check" key={p.id}><Checkbox label={p.name} on={draft.paths.includes(p.id)} onChange={(on) => {
          const paths = on ? [...draft.paths, p.id] : draft.paths.filter((id) => id !== p.id);
          update({ paths, ...(!visible({ ...draft, paths }).auth ? { token: "" } : {}) });
        }} />{p.name}{p.unofficial && <small>{T("Unofficial", "非公式")}</small>}</label>)}
      </fieldset>}
      {v.dual && check("local", T("Allow local MCP bridge imports (no hosted token needed)", "ローカル MCP ブリッジから取り込む（ホスト用トークン不要）"))}
      {v.auth && <label className="field"><span>{T("API key or access token", "API キーまたはアクセストークン")} · {credentialKeys[provider]}</span>
        <input type="password" autoComplete="new-password" spellCheck={false} maxLength={16384} value={draft.token}
          placeholder={draft.saved && !draft.clear ? T("•••••••• Saved · leave blank to keep", "•••••••• 保存済み・空欄で維持") : T("Raw value without Bearer", "Bearer を除いた値")}
          onChange={(e) => update({ token: e.target.value, clear: false })} /></label>}
      {draft.saved && !draft.token && (v.auth ? <Row name={T("Saved credential", "保存した認証情報")} hint={T("Remove the hosted method or switch to local access before clearing. To remove the last method, disconnect.", "削除するにはホスト型の選択を外すかローカルに切り替えます。最後の接続方法を削除する場合は接続を解除してください。")}>
        <button type="button" className="button" onClick={() => update({ clear: !draft.clear })}>{draft.clear ? T("Undo clear", "削除を取消") : T("Clear", "削除")}</button></Row>
        : <p className="notice">{T("Saving will remove the stored credential.", "保存すると認証情報が削除されます。")}</p>)}
      {v.endpoint && <>{field("endpoint", T("Public HTTPS MCP endpoint", "公開 HTTPS MCP エンドポイント"), "https://…")}
        <small>{T("Use a trusted service URL without secrets. Changing the URL or tool mappings requires a new token.", "秘密情報を含まない信頼できる URL を使います。URL やツール設定の変更には新しいトークンが必要です。")}</small></>}
      {v.essential && <div className="pair">{toolFields.map((key) => <label className="field" key={key}><span>{key} {key === "list" || key === "detail" ? T("(required)", "（必須）") : T("(optional)", "（任意）")}</span>
        <input value={o.tools?.[key] ?? ""} onChange={(e) => {
          const tools = { ...{ list: "", detail: "" }, ...o.tools, [key]: e.target.value };
          if (!e.target.value && key !== "list" && key !== "detail") delete tools[key];
          option({ tools });
        }} /></label>)}</div>}
      {v.push && <div className="pair">{field("uid", T("Vendor user ID", "連携先のユーザー ID"))}
        {provider === "pocket" && field("organization", T("Organization ID (optional)", "組織 ID（任意）"))}</div>}
      {old?.hasWebhookSecret && (!v.push || old.options.uid !== o.uid || old.options.organization !== o.organization) &&
        <p className="notice">{T("This change immediately disables the current webhook URL and secret.", "現在のウェブフック URL とシークレットは直ちに無効になります。")}</p>}
      {v.pocket && <label className="field"><span>{T("Trusted audio hosts, comma separated (optional)", "信頼する音声ホストをカンマ区切りで入力（任意）")}</span>
        <input placeholder="cdn.example.com" value={draft.hosts} onChange={(e) => update({ hosts: e.target.value })} /></label>}
      {v.libre && <p>{T("PKT01 firmware 1.7 or 1.8. Choose a date and authorized session key file during import. The browser uses BLE. Wi-Fi AP requires a WifiApTransport host.", "PKT01 の 1.7 / 1.8 系に対応。取り込み時に日付と正規のセッションキーファイルを選びます。ブラウザは BLE 専用です。Wi-Fi AP には WifiApTransport 対応ホストが必要です。")}</p>}
      {(v.libre || v.dock) && <>
        <div className="pair">{v.dock && <label className="field"><span>{T("Model", "機種")}</span><Select value={o.model ?? ""} options={[["", T("Choose…", "選択…")], ["H1E", "H1E"], ["P1", "P1"]]} onChange={(model) => option({ model, firmware: null })} /></label>}
          {field("firmware", T("Firmware version", "ファームウェアバージョン"), v.libre ? "1.8.9" : o.model === "P1" ? "1.2.26 / 1.4.x" : "6.2.5 / 6.3.0")}</div>
        {check("unofficial", T("I agree to use an unofficial interface.", "非公式の接続方法の使用に同意します。"))}
        {v.dock && check("experimental", T("I accept experimental USB access.", "実験的な USB 接続に同意します。"))}
      </>}
      {old?.hasBridgeToken && <small>{T("Changing the folder or local methods revokes the bridge token.", "フォルダやローカル接続方法の変更でブリッジトークンは無効になります。")}</small>}
      {!session.accounts && <p className="notice">{sharedWarning()}</p>}
      {error && <p className="problem" role="alert">{error}</p>}
    </div>
  </Dialog>;
}
