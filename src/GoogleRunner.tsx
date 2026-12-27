import { useEffect, useState, useRef } from "react";
import type { Online } from "../shared/runner";
import { T } from "./prefs";
import { Dialog } from "./ui";
import { useApp } from "./store";

export function GoogleRunner({ runner }: { runner: Online }) {
  const { show } = useApp();
  if (!runner.google) return null;
  const status = {
    ready: T("Signed in", "ログイン済み"),
    guest: T("Guest", "ゲスト"),
    checking: T("Checking account…", "アカウントを確認中…"),
    connecting: T("Signing in…", "ログイン中…"),
    expired: T("Sign-in required", "ログインが必要です"),
    error: T("Cannot verify account", "アカウントを確認できません"),
  }[runner.google];
  const connected = runner.google === "ready";
  const busy =
    runner.capacity.meet !== runner.free.meet || ["checking", "connecting"].includes(runner.google);
  return (
    <span className="google-runner">
      Google Meet · {status}{" "}
      <button
        type="button"
        className="link"
        disabled={busy}
        onClick={() => show(<GoogleSession runner={runner} logout={connected} />)}
      >
        {connected
          ? T("Sign out", "ログアウト")
          : runner.google === "guest"
            ? T("Sign in to Google", "Google にログイン")
            : T("Reconnect", "再接続")}
      </button>
      {!connected && (runner.google === "expired" || runner.google === "error") && (
        <button
          className="link"
          disabled={busy}
          onClick={() => show(<GoogleSession runner={runner} logout />)}
        >
          {T("Use guest mode", "ゲストに戻す")}
        </button>
      )}
    </span>
  );
}

function GoogleSession({ runner, logout }: { runner: Online; logout: boolean }) {
  const { show } = useApp();
  const [state, set] = useState("idle"),
    [frame, display] = useState("");
  const [pasteHint, setPasteHint] = useState("");
  const socket = useRef<WebSocket | null>(null);
  const screen = useRef<HTMLCanvasElement>(null);
  const send = (input: object) => {
    if (socket.current?.readyState === 1) socket.current.send(JSON.stringify(input));
  };
  function paste(value: string) {
    const text = value.replace(/[\r\n]+$/, "");
    if (!text || text.length > 512 || /[\x00-\x1f\x7f]/.test(text)) {
      setPasteHint(T("Paste one line of up to 512 characters.", "512 文字以内の 1 行を貼り付けてください。"));
      return;
    }
    send({ text });
    setPasteHint("");
    screen.current?.focus({ preventScroll: true });
  }
  async function pasteFromClipboard() {
    try {
      const value = await navigator.clipboard.readText();
      if (screen.current) paste(value);
    } catch {
      screen.current?.focus({ preventScroll: true });
      setPasteHint(
        T("Select a field and press ⌘V or Ctrl+V.", "入力欄を選び、⌘V または Ctrl+V を押してください。"),
      );
    }
  }
  useEffect(
    () => () => {
      socket.current?.close();
      socket.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!frame) return;
    const image = new Image();
    image.onload = () => screen.current?.getContext("2d")?.drawImage(image, 0, 0);
    image.src = "data:image/jpeg;base64," + frame;
    return () => {
      image.onload = null;
    };
  }, [frame]);
  function start() {
    set("waiting");
    const url = new URL("/api/runners/" + runner.key + "/" + runner.instance + "/google", location.origin);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(url);
    socket.current = ws;
    ws.onopen = () => send({ action: logout ? "logout" : "login" });
    ws.onmessage = ({ data }) => {
      if (typeof data !== "string") return;
      if (data.startsWith("frame:")) {
        display(data.slice(6));
        set("active");
      } else {
        display("");
        set(data);
      }
    };
    ws.onclose = () => {
      display("");
      set((s) => (["waiting", "active", "verifying"].includes(s) ? "error" : s));
    };
  }
  const close = () => show(null);
  const title = logout
    ? T("Sign out of Google", "Google からログアウト")
    : T("Sign in to Google", "Google にログイン");
  return (
    <Dialog
      title={title}
      wide
      onClose={close}
      actions={
        <>
          <button className="button" onClick={close}>
            {T("Close", "閉じる")}
          </button>
          {state === "active" && (
            <button type="button" className="button" onClick={pasteFromClipboard}>
              {T("Paste", "貼り付け")}
            </button>
          )}
          {state === "active" && (
            <button className="button primary" onClick={() => send({ action: "verify" })}>
              {T("Verify sign-in", "ログインを確認")}
            </button>
          )}
          {state === "idle" && (
            <button className="button primary" onClick={start}>
              {logout ? title : T("Open runner browser", "ランナーのブラウザを開く")}
            </button>
          )}
        </>
      }
    >
      <p>
        {runner.instance.slice(0, 8)} ·{" "}
        {logout
          ? T(
              "Remove the saved Google profile from this runner and return to guest mode?",
              "このランナーの Google プロフィールを削除してゲストに戻しますか？",
            )
          : T(
              "Use a dedicated recorder account. Your screen and input pass through this OpenMimi server to the runner. Continue only if you trust both operators. The runner saves your Google session.",
              "録音専用のアカウントを使用してください。画面と入力内容は OpenMimi サーバーを経由してランナーに届きます。両方の管理者を信頼できる場合のみ続行してください。ランナーにログイン状態を保存します。",
            )}
      </p>
      {state === "active" && (
        <>
          <p>
            {T(
              "Select a field, then type or use Paste. Sign in within 10 minutes. When Meet opens, select Verify sign-in.",
              "入力欄を選び、入力または貼り付けをしてください。10 分以内にログインし、Google Meet が開いたら「ログインを確認」を選択してください。画面を閉じると設定を中止します。",
            )}
          </p>
          {pasteHint && <p role="alert">{pasteHint}</p>}
          <canvas
            ref={screen}
            tabIndex={0}
            width={960}
            height={720}
            aria-label={title}
            style={{ width: "100%", cursor: "pointer" }}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              e.currentTarget.focus();
              send({ x: ((e.clientX - r.left) * 960) / r.width, y: ((e.clientY - r.top) * 720) / r.height });
            }}
            onKeyDown={(e) => {
              if (e.metaKey || e.ctrlKey || e.altKey || e.key === "Shift") return;
              e.preventDefault();
              send(e.key.length === 1 ? { text: e.key } : { key: e.key });
            }}
            onPaste={(e) => {
              e.preventDefault();
              paste(e.clipboardData.getData("text/plain"));
            }}
            onWheel={(e) => send({ scroll: e.deltaY })}
          />
        </>
      )}
      <p role="status">
        {state === "verifying"
          ? T("Checking the saved Google session…", "保存したログイン状態を確認中…")
          : state === "expired"
            ? T(
                "Google Meet did not confirm sign-in. Close this window and reconnect.",
                "ログインを確認できません。画面を閉じて再接続してください。",
              )
            : state === "waiting"
              ? T("Connecting…", "接続中…")
              : state === "ready"
                ? T("Google connected.", "Google に接続しました。")
                : state === "guest"
                  ? T("Guest mode enabled.", "ゲストに戻しました。")
                  : state === "busy"
                    ? T("Runner busy. Try again later.", "ランナーは使用中です。後で再試行してください。")
                    : state === "error"
                      ? T(
                          "Session ended. Check the runner and try again.",
                          "接続が終了しました。ランナーを確認して再試行してください。",
                        )
                      : ""}
      </p>
    </Dialog>
  );
}
