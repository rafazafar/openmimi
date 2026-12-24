import { type FormEvent, type ReactNode, StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { message, setPref, T } from "../src/prefs";
import { Icon } from "../src/ui";
import { Brand } from "./parts";
import { readAddress } from "./address";
import { askToReach, type Found, giveUp, look, mayReach, savedServer, saveServer } from "./server";
import "../src/styles.css";
import "./style.css";

const Step = ({
  n,
  done,
  title,
  children,
}: {
  n: number;
  done: boolean;
  title: string;
  children: ReactNode;
}) => (
  <li className={done ? "done" : ""}>
    <span className="mark" aria-hidden="true">
      {done ? <Icon n="check" size={14} /> : n}
    </span>
    <div>
      <h2>
        {title}
        {done && <span className="sr"> {T("Done", "完了")}</span>}
      </h2>
      {children}
    </div>
  </li>
);

function Setup() {
  const [server, setServer] = useState(savedServer()),
    [typed, setTyped] = useState(server ?? ""),
    [found, setFound] = useState<Found | null>(null),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState("");
  const [mic, setMic] = useState<PermissionState>("prompt"),
    [micProblem, setMicProblem] = useState("");
  const check = useCallback(async (origin: string) => {
    if (await mayReach(origin)) await look(origin).then(setFound, () => undefined);
    else setFound(null);
  }, []);
  // People sign in on another tab and come back.
  useEffect(() => {
    if (!server) return;
    void check(server);
    const again = () => void check(server);
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, [server, check]);
  useEffect(() => {
    let p: PermissionStatus | undefined;
    void navigator.permissions.query({ name: "microphone" as PermissionName }).then((s) => {
      p = s;
      setMic(s.state);
      s.onchange = () => setMic(s.state);
    });
    return () => {
      if (p) p.onchange = null;
    };
  }, []);

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    setProblem("");
    const origin = readAddress(typed);
    if (!origin)
      return setProblem(
        T(
          "Enter the address you open OpenMimi with, such as mimi.example.com.",
          "OpenMimi を開くときのアドレスを入力してください（例：mimi.example.com）。",
        ),
      );
    // Chrome only asks right after a click, so this goes before anything else.
    if (!(await askToReach(origin)))
      return setProblem(
        T(
          "Without access to this address, recordings cannot be sent there.",
          "このアドレスへのアクセスを許可しないと、録音を送信できません。",
        ),
      );
    setBusy(true);
    try {
      const f = await look(origin);
      if (f.is === "something else") {
        await giveUp(origin, server);
        return setProblem(
          T(
            "This address opens, but it is not OpenMimi. Check the address, or update your OpenMimi.",
            "このアドレスは OpenMimi ではないようです。アドレスを確認するか、OpenMimi を更新してください。",
          ),
        );
      }
      await giveUp(server, origin);
      saveServer(origin);
      setServer(origin);
      setTyped(origin);
      setFound(f);
    } catch (x) {
      await giveUp(origin, server);
      setProblem(message(x));
    } finally {
      setBusy(false);
    }
  };
  const allow = async () => {
    setMicProblem("");
    try {
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
      setMic("granted");
    } catch (x) {
      setMicProblem(
        x instanceof DOMException && x.name === "NotFoundError"
          ? T("No microphone was found.", "マイクが見つかりません。")
          : T(
              "The microphone is blocked. Click the icon at the left of the address bar to allow it. You can also record without it.",
              "マイクがブロックされています。アドレスバーの左のアイコンから許可してください。マイクなしで録音することもできます。",
            ),
      );
    }
  };
  const connected = server !== null && found !== null,
    signedIn = found?.is === "ready";
  return (
    <>
      <Brand />
      <h1>{T("Record meetings from Chrome", "Chrome から会議を録音")}</h1>
      <p>
        {T(
          "Records what you hear in a browser tab together with your microphone, and sends it to your own OpenMimi. Nothing goes anywhere else, unless you turn on the live transcript, which uses ElevenLabs.",
          "ブラウザのタブの音声とマイクを一緒に録音し、自分の OpenMimi に送信します。他の場所には送信されません。ただし、リアルタイム文字起こしをオンにした場合は、ElevenLabs にも送信されます。",
        )}
      </p>
      <ol>
        <Step n={1} done={connected} title={T("Connect your OpenMimi", "OpenMimi に接続")}>
          <form onSubmit={(e) => void connect(e)}>
            <input
              type="text"
              inputMode="url"
              autoFocus={!server}
              spellCheck={false}
              autoComplete="url"
              aria-label={T("Address", "アドレス")}
              placeholder="mimi.example.com"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            <button
              className={`button ${connected ? "" : "primary"}`}
              disabled={busy || !typed.trim() || (connected && typed === server)}
            >
              {busy && <span className="spin" aria-hidden="true" />}
              {connected ? T("Change", "変更") : T("Connect", "接続")}
            </button>
          </form>
          {problem && (
            <p role="alert" className="problem">
              {problem}
            </p>
          )}
          {!connected && (
            <p className="hint">
              {T(
                "Chrome asks if the extension may use this address. It is the only one it asks for.",
                "このアドレスの使用許可を Chrome が確認します。他のアドレスは求めません。",
              )}{" "}
              <a className="link" href="https://openmimi.zafar.dev" target="_blank" rel="noreferrer">
                {T("What is OpenMimi?", "OpenMimi とは？")}
              </a>
            </p>
          )}
        </Step>
        <Step n={2} done={signedIn} title={T("Sign in", "サインイン")}>
          {signedIn ? (
            <p className="hint">
              {T(
                "The extension uses your sign-in to OpenMimi in this browser.",
                "このブラウザでの OpenMimi のサインイン情報を使用します。",
              )}
            </p>
          ) : (
            <button
              type="button"
              className={`button ${connected ? "primary" : ""}`}
              disabled={!connected}
              onClick={() => void chrome.tabs.create({ url: server! })}
            >
              {T("Open OpenMimi and sign in", "OpenMimi を開いてサインイン")}
            </button>
          )}
        </Step>
        <Step n={3} done={mic === "granted"} title={T("Allow your microphone", "マイクを許可")}>
          <p className="hint">
            {T(
              "So that your own voice is in the recording. It is only used while you record.",
              "自分の声を録音するために使用します。録音中以外は使用しません。",
            )}
          </p>
          {mic !== "granted" && (
            <button
              type="button"
              className={`button ${signedIn ? "primary" : ""}`}
              onClick={() => void allow()}
            >
              <Icon n="mic" />
              {T("Allow microphone", "マイクを許可")}
            </button>
          )}
          {micProblem && (
            <p role="alert" className="problem">
              {micProblem}
            </p>
          )}
        </Step>
      </ol>
      {signedIn && (
        <section className="ready">
          <h2>{T("Ready to record", "録音の準備ができました")}</h2>
          <p>
            {T(
              "Open your meeting in a tab, then click the OpenMimi button in the toolbar. If you do not see it, click the puzzle icon and pin OpenMimi.",
              "会議をタブで開き、ツールバーの OpenMimi のボタンをクリックしてください。表示されていない場合は、パズルのアイコンをクリックして OpenMimi を固定してください。",
            )}
          </p>
          <p className="hint">
            {T(
              "It hears meetings in browser tabs. The Zoom and Teams desktop apps cannot be recorded, so join from the browser instead.",
              "録音できるのはブラウザのタブで開いた会議です。Zoom や Teams のデスクトップアプリは録音できないため、ブラウザから参加してください。",
            )}
          </p>
        </section>
      )}
    </>
  );
}

setPref({ theme: "device" });
document.title = T("Set up OpenMimi", "OpenMimi の設定");
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Setup />
  </StrictMode>,
);
