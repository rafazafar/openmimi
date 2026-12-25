import { useEffect, useState } from "react";
import { call, read } from "./api/transport";
import { Confirm } from "./Confirm";
import { T } from "./prefs";
import { Row } from "./SettingsControls";
import { useApp } from "./store";

export function Assistants() {
  const { session, attempt, show } = useApp();
  const [enabled, setEnabled] = useState<boolean>(),
    [key, setKey] = useState(""),
    [busy, setBusy] = useState(false);
  const url = location.origin + "/mcp",
    title = T("AI assistants (MCP)", "AI アシスタント（MCP）");
  useEffect(() => {
    if (session.accounts) return;
    void attempt(async () => setEnabled((await read<{ enabled: boolean }>("/assistant-key")).enabled));
  }, [attempt, session.accounts]);
  if (session.accounts)
    return (
      <Row
        name={title}
        off
        why={T("Requires a shared password.", "共通パスワードが必要です。")}
        hint={T(
          "Shared keys are unavailable with Cloudflare Access. Export selected records as Markdown instead.",
          "Cloudflare Access では共通キーを使用できません。記録を選択して Markdown で書き出してください。",
        )}
      />
    );
  const change = async () => {
    setBusy(true);
    await attempt(async () => {
      if (enabled) {
        await call("/assistant-key", "DELETE");
        setKey("");
      } else {
        const result = await call("/assistant-key", "POST");
        setKey(((await result.json()) as { key: string }).key);
      }
      setEnabled(!enabled);
    });
    setBusy(false);
  };
  const revoke = T("Revoke key", "キーを無効化");
  const copy = (value: string) =>
    void attempt(() => navigator.clipboard.writeText(value), T("Copied.", "コピーしました。"));
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) setKey("");
      }}
    >
      <summary className="row">
        <b>{title}</b>
        {enabled === undefined ? "…" : enabled ? T("Key active", "キーは有効です") : T("Off", "オフ")}
      </summary>
      <div className="runner-form">
        <p>
          {T(
            "Anyone with the key can search and read all meetings available with the shared password. Your assistant provider receives the text it reads. Only use this key with a personal assistant.",
            "キーを持つ人は、共通パスワードで開けるすべての記録を検索、閲覧できます。AI サービスの提供元に閲覧した内容が送信されます。個人用の AI アシスタントだけに設定してください。",
          )}
        </p>
        <label>
          {T("Server URL", "サーバー URL")}
          <input readOnly value={url} onFocus={(e) => e.target.select()} />
        </label>
        <button className="button" onClick={() => copy(url)}>
          {T("Copy URL", "URL をコピー")}
        </button>
        <p>
          {T(
            "In Claude, add a custom connector with this URL. Choose bearer token and paste the key. For other MCP clients, set the Authorization header to Bearer followed by a space and the key.",
            "Claude でカスタムコネクタを追加し、この URL を入力してください。Bearer トークンを選択し、キーを貼り付けてください。他の MCP クライアントでは、Authorization ヘッダーに Bearer、半角スペース、キーの順に入力してください。",
          )}
        </p>
        {key && (
          <>
            <label>
              {T(
                "Save the key now. You cannot see it again after you close this section.",
                "キーを保存してください。この欄を閉じると再表示できません。",
              )}
              <textarea readOnly rows={3} value={key} onFocus={(e) => e.target.select()} />
            </label>
            <button className="button" onClick={() => copy(key)}>
              {T("Copy key", "キーをコピー")}
            </button>
          </>
        )}
        <button
          disabled={busy || enabled === undefined}
          className={enabled ? "button danger" : "button primary"}
          onClick={() =>
            enabled
              ? show(
                  <Confirm
                    title={T("Revoke the assistant key?", "キーを無効にしますか？")}
                    action={revoke}
                    onYes={() => void change()}
                  >
                    {T(
                      "All assistants using this key will lose access.",
                      "このキーを使用するすべての AI アシスタントから接続できなくなります。",
                    )}
                  </Confirm>,
                )
              : void change()
          }
        >
          {enabled ? revoke : T("Create key", "キーを作成")}
        </button>
      </div>
    </details>
  );
}
