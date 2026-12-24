import { useEffect, useRef, useState } from "react";
import { webhookAddress } from "../../shared/recorders/connections";
import { ApiError } from "../api/transport";
import { T } from "../prefs";
import { useApp } from "../store";
import { Dialog, Icon } from "../ui";

// A late response must not reopen a proof after navigation, including a back/forward cache restore.
export function useProofLifetime() {
  const generation = useRef(0);
  useEffect(() => {
    const end = () => {
      generation.current++;
    };
    addEventListener("pagehide", end);
    return () => {
      end();
      removeEventListener("pagehide", end);
    };
  }, []);
  return () => {
    const started = generation.current;
    return () => started === generation.current;
  };
}

export function feedback(e: unknown, fallback?: string) {
  const code = e instanceof ApiError ? e.code : e;
  switch (code) {
    case "destination":
    case "destination_forbidden":
      return T("Choose an editable folder you own.", "自分が所有し、編集できるフォルダを選択してください。");
    case "invalid_endpoint":
      return T(
        "Use a public HTTPS address without a query and enter a fresh token.",
        "クエリを含まない公開 HTTPS URL と新しいトークンを入力してください。",
      );
    case "invalid_path":
    case "opt_in_required":
      return T(
        "Check the selected methods, model, firmware and permissions.",
        "接続方法、機種、ファームウェア、同意の設定を確認してください。",
      );
    case "missing_credential":
    case "reconnect":
      return T(
        "Enter a new API key or token, then test again.",
        "API キーまたはトークンを再入力し、テストしてください。",
      );
    case "unsupported":
      return T(
        "Check the service address and read tools.",
        "サービスの URL と読み取りツールを確認してください。",
      );
    case "unavailable":
      return T(
        "Service unavailable. Try again later.",
        "現在サービスを利用できません。後でもう一度お試しください。",
      );
    case "encryption_unavailable":
      return T(
        "Ask the operator to set ENCRYPTION_KEY.",
        "管理者に ENCRYPTION_KEY の設定を依頼してください。",
      );
    case "encryption":
    case "decryption_failed":
      return T("Ask the operator to check the encryption keys.", "管理者に暗号鍵の確認を依頼してください。");
    case "rate_limited":
      return T(
        "Too many requests. Try again in a minute.",
        "リクエストが多すぎます。1 分後にもう一度お試しください。",
      );
    case "invalid_connection":
    case "payload_too_large":
      return T(
        "Check the fields and enter only the raw key, without spaces or a Bearer prefix.",
        "入力内容を確認し、空白や Bearer を除いたキーだけを入力してください。",
      );
    case "stale_connection":
    case "connection_not_found":
    case "configuration_changed":
    case "push_disabled":
    case "bridge_disabled":
      return T(
        "Connection changed. Close and reopen to see the latest settings.",
        "接続設定が変更されました。閉じてから再度開いてください。",
      );
    default:
      return (
        fallback ??
        T(
          "Couldn’t confirm the change. Reload and check before retrying. Rotate any lost secret.",
          "変更を確認できませんでした。再読み込みして確認し、紛失したシークレットは再発行してください。",
        )
      );
  }
}
export function Copy({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState(""),
    ref = useRef<HTMLElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus(T("Copied", "コピーしました"));
    } catch {
      if (ref.current) window.getSelection()?.selectAllChildren(ref.current);
      setStatus(T("Copy the selected text manually.", "選択したテキストを手動でコピーしてください。"));
    }
  }
  return (
    <div className="recorder-copy">
      <small>{label}</small>
      <code ref={ref} tabIndex={0}>
        {value}
      </code>
      <button
        type="button"
        className="button"
        onClick={() => void copy()}
        aria-label={T(`Copy ${label}`, `${label} をコピー`)}
      >
        <Icon n="copy" size={15} />
        {T("Copy", "コピー")}
      </button>
      <small role="status">{status}</small>
    </div>
  );
}
export function Proof({ secret, url, omiUid }: { secret: string; url?: string; omiUid?: string | null }) {
  const { show } = useApp(),
    close = () => show(null);
  return (
    <Dialog
      title={T("Copy now", "今すぐコピーしてください")}
      onClose={close}
      actions={
        <button type="button" className="button primary" onClick={close}>
          {T("Done", "完了")}
        </button>
      }
    >
      <p>
        {T(
          "Save this in a password manager. Once you close this window, you’ll need to rotate it to get a new one.",
          "パスワード管理ツールに保存してください。この画面を閉じると、再発行が必要になります。",
        )}
      </p>
      {url && <Copy label={T("Webhook URL", "ウェブフック URL")} value={webhookAddress(url, omiUid)} />}
      <Copy
        label={url ? T("Webhook secret", "ウェブフックシークレット") : T("Bridge token", "ブリッジトークン")}
        value={secret}
      />
    </Dialog>
  );
}
