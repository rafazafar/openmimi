import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { readLink } from "../shared/links";
import { type Folder, folderPath } from "../shared/library";
import { type Language, LANGUAGES } from "../shared/meetings";
import { clock } from "../shared/transcript";
import { meetingsApi } from "../src/api/meetings";
import { libraryApi } from "../src/api/library";
import { setServer } from "../src/api/transport";
import { message, setPref, spokenName, T, usePrefs, when } from "../src/prefs";
import { discard, type Saved, unsaved } from "../src/recorder";
import { Icon, IconButton, Select } from "../src/ui";
import { type Choice, type State, tell } from "./messages";
import { Brand, Switch } from "./parts";
import { type Found, look, mayReach, savedServer } from "./server";
import "../src/styles.css";
import "./style.css";

type Tab = {
  id: number;
  title: string;
  /** Chrome lets nobody record its own pages. */ open: boolean;
  /** The address of the video it shows, if it is a page OpenMimi can take a video from. */ video:
    string | null;
};
const thisTab = async (): Promise<Tab | null> => {
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  const link = readLink(t?.url ?? "");
  return t?.id === undefined
    ? null
    : {
        id: t.id,
        title: (t.title ?? "").trim().slice(0, 150),
        open: /^(https?|file):/.test(t.url ?? ""),
        video: link?.video ? link.url : null,
      };
};
const setUp = () => {
  void chrome.runtime.openOptionsPage();
  window.close();
};
const visit = (path = "/") => {
  void chrome.tabs.create({ url: `${savedServer()}${path}` });
  window.close();
};
const microphone = async () =>
  (await navigator.permissions.query({ name: "microphone" as PermissionName })).state === "granted";
const Problem = ({ children }: { children: string }) => (
  <p role="alert" className="notice bad">
    <Icon n="alert" />
    <span>{children}</span>
  </p>
);

function Start({
  tab,
  folders,
  elevenlabs,
  onStart,
}: {
  tab: Tab;
  folders: Folder[];
  elevenlabs: boolean;
  onStart: () => void;
}) {
  const { spoken } = usePrefs(),
    [name, setName] = useState(tab.title),
    [language, setLanguage] = useState<Language>(spoken),
    [folder, setFolder] = useState(""),
    [mic, setMic] = useState(true),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState(""),
    [video, setVideo] = useState(elevenlabs ? tab.video : null);
  useEffect(() => {
    void microphone().then(setMic);
  }, []);
  const places = folders
    .filter((f) => f.level === 2)
    .map(
      (f) =>
        [
          f.id,
          folderPath(folders, f.id)
            .map((x) => x.name)
            .join(" / "),
        ] as const,
    )
    .sort((a, b) => a[1].localeCompare(b[1]));
  const start = async () => {
    setBusy(true);
    setProblem("");
    setPref({ spoken: language });
    const choice: Choice = { name: name.trim(), language, folder: folder || null, mic },
      reply = await tell({ to: "background", do: "start", tab: tab.id, choice });
    setBusy(false);
    if (!reply || reply.problem)
      setProblem(
        reply?.problem ??
          T(
            "The recording could not start. Try again.",
            "録音を開始できませんでした。もう一度お試しください。",
          ),
      );
    else onStart();
  };
  const importVideo = async () => {
    setBusy(true);
    setProblem("");
    setPref({ spoken: language });
    try {
      visit(`/m/${await meetingsApi.fromLink(video!, language, folder || null)}`);
    } catch (e) {
      setProblem(message(e));
      setBusy(false);
    }
  };
  // Only a page that people see may ask for the microphone, and this small window closes as soon as Chrome asks.
  const changeMic = async (on: boolean) => {
    if (on && !(await microphone())) setUp();
    else setMic(on);
  };
  if (!tab.open)
    return (
      <p className="hint">
        {T(
          "Open the tab with your meeting, then click the OpenMimi button again. Chrome does not let extensions record this page.",
          "会議のタブを開いてから、もう一度 OpenMimi のボタンをクリックしてください。このページは Chrome の制限により録音できません。",
        )}
      </p>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void (video ? importVideo() : start());
      }}
    >
      {video ? (
        <p className="name" title={tab.title}>
          {tab.title}
        </p>
      ) : (
        <label className="field">
          <span>{T("Name", "名前")}</span>
          <input value={name} maxLength={150} disabled={busy} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span>{T("Spoken language", "話されている言語")}</span>
        <Select
          value={language}
          disabled={busy}
          options={(Object.keys(LANGUAGES) as Language[]).map((l) => [l, spokenName(l)] as const)}
          onChange={setLanguage}
        />
      </label>
      <label className="field">
        <span>{T("Save to", "保存先")}</span>
        <Select
          value={folder}
          disabled={busy}
          options={[["", T("Unassigned", "未分類")], ...places]}
          onChange={setFolder}
        />
      </label>
      {!video && (
        <div className="choice">
          <span>
            <b>{T("Record my microphone", "マイクも録音する")}</b>
            <small>
              {T("Without it, only the others are heard.", "オフにすると、相手の声だけが録音されます。")}
            </small>
          </span>
          <Switch
            on={mic}
            label={T("Record my microphone", "マイクも録音する")}
            onChange={(on) => void changeMic(on)}
          />
        </div>
      )}
      {problem && <Problem>{problem}</Problem>}
      <button className="button primary" disabled={busy}>
        {busy ? <span className="spin" aria-hidden="true" /> : <Icon n={video ? "play2" : "mic"} />}
        {video ? T("Transcribe this video", "この動画を文字起こし") : T("Start recording", "録音を開始")}
      </button>
      {video ? (
        <>
          <p className="hint">
            {T(
              "OpenMimi fetches the video itself, so you do not have to play it.",
              "OpenMimi が動画を取得するため、再生する必要はありません。",
            )}
          </p>
          <button type="button" className="button plain" disabled={busy} onClick={() => setVideo(null)}>
            {T("Record the sound instead", "代わりに音声を録音")}
          </button>
        </>
      ) : (
        <p className="hint">
          {T(
            "Tell everyone in the meeting that you are recording. Wear headphones so voices are not recorded twice.",
            "録音することを参加者全員に伝えてください。音声が二重に録音されないよう、ヘッドホンの使用をおすすめします。",
          )}
        </p>
      )}
    </form>
  );
}

function Recording({
  now,
  elevenlabs,
  onChange,
}: {
  now: Extract<State, { at: "recording" }>;
  elevenlabs: boolean;
  onChange: () => void;
}) {
  const [sure, setSure] = useState(false),
    [problem, setProblem] = useState(""),
    run = (what: "pause" | "resume" | "finish" | "discard") =>
      void tell({ to: "recorder", do: what }).then(onChange);
  // Chrome only opens the side panel right after a click, so that goes before anything else.
  const listen = async () => {
    setProblem("");
    // Not waiting for it, because the panel may take the place of this window.
    try {
      const shown = chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT }),
        r = await tell({ to: "recorder", do: "listen" });
      await shown;
      if (r?.problem) setProblem(r.problem);
      else window.close();
    } catch (e) {
      setProblem(message(e));
    }
  };
  return (
    <section className="live" aria-label={T("Recording", "録音中")}>
      <p className="name" title={now.name}>
        {now.name}
      </p>
      <p className="timer" role="timer">
        {clock(now.seconds)}
      </p>
      <p className={`state ${now.paused ? "paused" : ""}`}>
        {now.paused ? T("Paused", "一時停止中") : T("Recording", "録音中")}
      </p>
      <div className="level" aria-hidden="true">
        <i style={{ width: `${now.paused ? 0 : Math.round(now.level * 100)}%` }} />
      </div>
      {now.silent && (
        <Problem>
          {T(
            "No sound has come from this tab yet. If the meeting is in another tab or in an app, it is not being recorded.",
            "このタブからまだ音声が聞こえません。別のタブやアプリで会議をしている場合、録音されていません。",
          )}
        </Problem>
      )}
      {now.warnings.map((w) => (
        <Problem key={w}>{w}</Problem>
      ))}
      {sure ? (
        <div
          className="ask"
          role="alertdialog"
          aria-label={T("Discard this recording?", "この録音を破棄しますか？")}
        >
          <p>
            {T(
              "Discard this recording? This cannot be undone.",
              "この録音を破棄しますか？元に戻すことはできません。",
            )}
          </p>
          <div className="pair">
            <button type="button" className="button" autoFocus onClick={() => setSure(false)}>
              {T("Keep recording", "録音を続ける")}
            </button>
            <button type="button" className="button destructive" onClick={() => run("discard")}>
              {T("Discard", "破棄")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <button type="button" className="button primary" onClick={() => run("finish")}>
            <Icon n="stop" />
            {T("Finish and transcribe", "終了して文字起こし")}
          </button>
          <div className="pair">
            <button type="button" className="button" onClick={() => run(now.paused ? "resume" : "pause")}>
              <Icon n={now.paused ? "mic" : "pause"} />
              {now.paused ? T("Resume", "再開") : T("Pause", "一時停止")}
            </button>
            <button type="button" className="button danger" onClick={() => setSure(true)}>
              {T("Discard", "破棄")}
            </button>
          </div>
          {elevenlabs && (
            <button type="button" className="button" onClick={() => void listen()}>
              <Icon n="text" />
              {T("Live transcript", "リアルタイム文字起こし")}
            </button>
          )}
          {elevenlabs && (
            <p className="hint">
              {T(
                "The live transcript also sends the sound to ElevenLabs while you record.",
                "リアルタイム文字起こしを使うと、録音中の音声が ElevenLabs にも送信されます。",
              )}
            </p>
          )}
          {problem && <Problem>{problem}</Problem>}
        </>
      )}
      <p className="hint">
        {T(
          "You can close this window. The recording goes on until you finish it or close the tab.",
          "このウィンドウは閉じてもかまいません。終了するか、タブを閉じるまで録音は続きます。",
        )}
      </p>
    </section>
  );
}

function Uploading({ now, onChange }: { now: Extract<State, { at: "uploading" }>; onChange: () => void }) {
  const [slow, setSlow] = useState(false);
  // Offered only when nothing moves, so that a double click on Finish does not reach it.
  useEffect(() => {
    setSlow(false);
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, [now.fraction]);
  return (
    <section className="live">
      <p className="name" title={now.name}>
        {now.name}
      </p>
      <p>
        {T("Uploading…", "アップロード中…")} {Math.round(now.fraction * 100)}%
      </p>
      <progress max={1} value={now.fraction} aria-label={T("Upload", "アップロード")} />
      <p className="hint">
        {T(
          "The record opens when it is done. You can close this window, but keep Chrome open.",
          "完了すると記録が開きます。このウィンドウは閉じてもかまいませんが、Chrome は開いたままにしてください。",
        )}
      </p>
      {slow && (
        <button
          type="button"
          className="button"
          onClick={() => void tell({ to: "background", do: "later" }).then(onChange)}
        >
          {T("Upload later", "後でアップロード")}
        </button>
      )}
    </section>
  );
}

/** Recordings that are still only in this browser. */
function Leftovers({ list, onChange }: { list: Saved[]; onChange: () => void }) {
  const [sure, setSure] = useState("");
  if (!list.length) return null;
  return (
    <section className="leftovers">
      <h2>{T("Not uploaded yet", "未アップロードの録音")}</h2>
      <ul>
        {list.map((r) => (
          <li key={r.id}>
            <span>
              <b title={r.name}>{r.name || T("Recording", "録音")}</b>
              <small>{when(r.startedAt)}</small>
            </span>
            {sure === r.id ? (
              <>
                <button
                  type="button"
                  className="button destructive"
                  onClick={() => void discard(r.id).then(onChange)}
                >
                  {T("Discard", "破棄")}
                </button>
                <IconButton icon="x" label={T("Cancel", "キャンセル")} onClick={() => setSure("")} />
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="button"
                  onClick={() => void tell({ to: "background", do: "send", id: r.id }).then(onChange)}
                >
                  {T("Upload", "アップロード")}
                </button>
                <IconButton icon="trash" label={T("Discard", "破棄")} onClick={() => setSure(r.id)} />
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Popup() {
  const [now, setNow] = useState<State | null>(null),
    [left, setLeft] = useState<Saved[]>([]),
    [tab, setTab] = useState<Tab | null>(null),
    [found, setFound] = useState<Found | { is: "unreachable"; problem: string } | { is: "no access" } | null>(
      null,
    ),
    [folders, setFolders] = useState<Folder[]>([]),
    at = useRef("");
  const ask = useCallback(async () => {
    const s = (await tell<State>({ to: "recorder", do: "state" })) ?? { at: "idle" };
    setNow(s);
    if (at.current === s.at) return;
    at.current = s.at;
    const list = await unsaved();
    setLeft(list);
    if (s.at === "idle") void tell({ to: "background", do: "badge", at: list.length ? "alert" : "idle" });
  }, []);
  const changed = () => {
    at.current = "";
    void ask();
  };
  const find = useCallback(async () => {
    const server = savedServer()!;
    setFound(null);
    if (!(await mayReach(server))) return setFound({ is: "no access" });
    setServer(server);
    try {
      const f = await look(server);
      if (f.is === "ready") setFolders(await libraryApi.folders());
      setFound(f);
    } catch (e) {
      setFound({ is: "unreachable", problem: message(e) });
    }
  }, []);
  useEffect(() => {
    void ask();
    void thisTab().then(setTab);
    void find();
    const t = setInterval(() => void ask(), 200);
    return () => clearInterval(t);
  }, [ask, find]);
  const elevenlabs = found?.is === "ready" && found.elevenlabs,
    idle = now?.at === "idle" || now?.at === "failed";
  return (
    <>
      <header>
        <Brand />
        <IconButton icon="home" label={T("Open OpenMimi", "OpenMimi を開く")} onClick={() => visit()} />
        <IconButton icon="gear" label={T("Settings", "設定")} onClick={setUp} />
      </header>
      <main>
        {now?.at === "recording" && <Recording now={now} elevenlabs={elevenlabs} onChange={changed} />}
        {now?.at === "uploading" && <Uploading now={now} onChange={changed} />}
        {now?.at === "failed" && (
          <Problem>{`${T("The recording was not uploaded, but it is safe in this browser.", "録音をアップロードできませんでしたが、このブラウザに保存されています。")} ${now.problem}`}</Problem>
        )}
        {idle && (
          <Leftovers
            list={left}
            onChange={() => {
              if (now?.at === "failed") void tell({ to: "recorder", do: "dismiss" }).then(changed);
              else changed();
            }}
          />
        )}
        {idle &&
          (!found || !tab ? (
            <p className="wait">
              <span className="spin" />
              {T("Connecting…", "接続しています…")}
            </p>
          ) : found.is === "ready" ? (
            <Start tab={tab} folders={folders} elevenlabs={elevenlabs} onStart={changed} />
          ) : found.is === "signed-out" ? (
            <>
              <p>
                {T(
                  "Sign in to OpenMimi in this browser first.",
                  "先に、このブラウザで OpenMimi にサインインしてください。",
                )}
              </p>
              <button type="button" className="button primary" onClick={() => visit()}>
                {T("Sign in", "サインイン")}
              </button>
            </>
          ) : (
            <>
              <Problem>
                {found.is === "unreachable"
                  ? found.problem
                  : found.is === "no access"
                    ? T(
                        "Chrome no longer lets the extension use the address of your OpenMimi. Connect it again.",
                        "Chrome で OpenMimi のアドレスへのアクセスが許可されていません。もう一度接続してください。",
                      )
                    : T(
                        "There is no OpenMimi at the saved address.",
                        "保存されているアドレスに OpenMimi が見つかりません。",
                      )}
              </Problem>
              <div className="pair">
                <button type="button" className="button" onClick={() => void find()}>
                  {T("Try again", "再試行")}
                </button>
                <button type="button" className="button" onClick={setUp}>
                  {T("Change address", "アドレスを変更")}
                </button>
              </div>
            </>
          ))}
      </main>
    </>
  );
}

setPref({ theme: "device" });
if (savedServer())
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Popup />
    </StrictMode>,
  );
else setUp();
