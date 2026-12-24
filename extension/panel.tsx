import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { clock } from "../shared/transcript";
import type { Live } from "../src/live";
import { setPref, T } from "../src/prefs";
import { Icon } from "../src/ui";
import { type State, tell } from "./messages";
import { look, mayReach, savedServer } from "./server";
import "../src/styles.css";
import "./style.css";

/** The words of the recording as they are spoken, next to the meeting. */
function Panel() {
  const [now, setNow] = useState<State>({ at: "idle" }),
    [live, setLive] = useState<Live | null>(null),
    [elevenlabs, setElevenlabs] = useState(false),
    [problem, setProblem] = useState(""),
    feed = useRef<HTMLDivElement>(null),
    stuck = useRef(true),
    recording = now.at === "recording";
  useEffect(() => {
    const server = savedServer();
    if (recording && server)
      void mayReach(server)
        .then((may) => (may ? look(server) : null))
        .then(
          (f) => setElevenlabs(f?.is === "ready" && f.elevenlabs),
          () => undefined,
        );
  }, [recording]);
  useEffect(() => {
    const ask = async () => {
      const [s, w] = await Promise.all([
        tell<State>({ to: "recorder", do: "state" }),
        tell<Live | null>({ to: "recorder", do: "words" }),
      ]);
      setNow(s ?? { at: "idle" });
      setLive(w ?? null);
    };
    void ask();
    const t = setInterval(() => void ask(), 400);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (stuck.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [live]);
  if (now.at === "uploading")
    return (
      <p className="hint">
        {T(
          "Uploading the recording. It is transcribed in full afterwards.",
          "録音をアップロードしています。完了後に、すべて文字起こしされます。",
        )}
      </p>
    );
  if (now.at === "failed")
    return (
      <p className="problem" role="alert">
        {T(
          "The recording was not uploaded, but it is safe in this browser. Open OpenMimi from the toolbar to upload it.",
          "録音をアップロードできませんでしたが、このブラウザに保存されています。ツールバーの OpenMimi からアップロードしてください。",
        )}
      </p>
    );
  if (now.at !== "recording")
    return (
      <p className="hint">
        {T(
          "Start a recording with the OpenMimi button in the toolbar. Then select Live transcript to read along here.",
          "ツールバーの OpenMimi のボタンから録音を開始し、「リアルタイム文字起こし」を選ぶと、ここに文字が表示されます。",
        )}
      </p>
    );
  return (
    <>
      <header>
        <h1 title={now.name}>{now.name}</h1>
        <p className="meta">
          {now.paused ? T("Paused", "一時停止中") : T("Recording", "録音中")}{" "}
          <time>{clock(now.seconds)}</time>
        </p>
      </header>
      {!live ? (
        elevenlabs ? (
          <button
            type="button"
            className="button primary"
            onClick={() =>
              void tell({ to: "recorder", do: "listen" }).then((r) => setProblem(r?.problem ?? ""))
            }
          >
            <Icon n="text" />
            {T("Live transcript", "リアルタイム文字起こし")}
          </button>
        ) : (
          <p className="hint">
            {T(
              "The live transcript needs an OpenMimi that uses ElevenLabs.",
              "リアルタイム文字起こしには、ElevenLabs を利用する OpenMimi が必要です。",
            )}
          </p>
        )
      ) : (
        <div
          className="live-feed"
          role="log"
          tabIndex={0}
          aria-label={T("Live transcript", "リアルタイム文字起こし")}
          ref={feed}
          onScroll={(e) => {
            const b = e.currentTarget;
            stuck.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40;
          }}
        >
          {live.lines.map((l, i) => (
            <p key={i}>
              <time>{clock(l.at)}</time>
              <span>{l.text}</span>
            </p>
          ))}
          {live.partial && (
            <p className="partial">
              <time>{clock(now.seconds)}</time>
              <span>{live.partial}</span>
            </p>
          )}
          {live.state === "failed" ? (
            <p className="problem" role="alert">
              {T(
                `The live transcript stopped. ${live.problem} The recording continues and is transcribed in full afterwards.`,
                `リアルタイム文字起こしが停止しました。${live.problem} 録音は続いており、終了後にすべて文字起こしされます。`,
              )}
            </p>
          ) : live.state === "connecting" ? (
            <p className="hint">{T("Connecting…", "接続しています…")}</p>
          ) : (
            !live.lines.length &&
            !live.partial &&
            live.state === "on" && (
              <p className="hint">
                {T(
                  "Listening. Words appear here as people speak.",
                  "聞き取り中です。話した内容がここに表示されます。",
                )}
              </p>
            )
          )}
        </div>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {(live || elevenlabs) && (
        <p className="hint">
          {T(
            "While this is on, the sound also goes to ElevenLabs. It stops when the recording ends.",
            "オンの間は、音声が ElevenLabs にも送信されます。録音を終了すると停止します。",
          )}
        </p>
      )}
      <button type="button" className="button" onClick={() => void tell({ to: "recorder", do: "finish" })}>
        <Icon n="stop" />
        {T("Finish and transcribe", "終了して文字起こし")}
      </button>
    </>
  );
}

setPref({ theme: "device" });
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Panel />
  </StrictMode>,
);
