import { sessionSpeech } from "../../shared/speech";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { clock } from "../../shared/transcript";
import { T } from "../prefs";
import type { Recorder } from "../recorder";
import { useApp } from "../store";
import { LiveTranscript } from "../LiveTranscript";
import { Confirm } from "../Confirm";
import { Icon } from "../ui";

export function RecordingPage({ recorder }: { recorder: Recorder }) {
  const { finish, show, say, warnings, session } = useApp(),
    [seconds, setSeconds] = useState(() => recorder.seconds()),
    [paused, setPaused] = useState(recorder.paused),
    [ending, setEnding] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    levels = useRef<number[]>([]);
  useEffect(() => {
    const t = setInterval(() => {
      setSeconds(recorder.seconds());
      if (!paused) levels.current.push(recorder.level());
      const el = canvas.current;
      if (!el) return;
      const g = el.getContext("2d")!,
        dpr = devicePixelRatio,
        w = el.clientWidth,
        h = el.clientHeight,
        step = 5,
        fit = Math.floor(w / step);
      levels.current = levels.current.slice(-fit);
      if (el.width !== w * dpr) {
        el.width = w * dpr;
        el.height = h * dpr;
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = getComputedStyle(el).color;
      levels.current.forEach((v, i) => {
        const bar = Math.max(2, v * h);
        g.fillRect(w - (levels.current.length - i) * step, (h - bar) / 2, 3, bar);
      });
    }, 100);
    return () => clearInterval(t);
  }, [recorder, paused]);
  const live = useSyncExternalStore(
      (f) => recorder.listener?.subscribe(f) ?? (() => undefined),
      () => recorder.listener?.read() ?? null,
    ),
    [opening, setOpening] = useState(false),
    video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (video.current) video.current.srcObject = recorder.picture;
  }, [recorder]);
  const listen = async () => {
    setOpening(true);
    try {
      await recorder.listen();
    } catch {
      say(T("The live transcript could not start.", "リアルタイム文字起こしを開始できませんでした。"), true);
    }
    setOpening(false);
  };
  const end = async (keep: boolean) => {
    setEnding(true);
    await finish(keep);
  };
  return (
    <section className={`card recording ${live ? "with-live" : ""}`}>
      <h1>{paused ? T("Paused", "一時停止中") : T("Recording", "録音中")}</h1>
      <p className="timer" role="timer">
        {clock(seconds)}
      </p>
      {warnings.map((w) => (
        <p key={w} role="alert" className="notice bad">
          <Icon n="alert" />
          {w}
        </p>
      ))}
      {recorder.picture && (
        <video
          ref={video}
          className="preview"
          muted
          autoPlay
          playsInline
          aria-label={T("What is being recorded", "録画中の画面")}
        />
      )}
      <canvas ref={canvas} aria-hidden="true" className={paused ? "paused" : ""} />
      {live && <LiveTranscript live={live} seconds={seconds} showSpinner />}
      <div className="row">
        <button
          className="button"
          disabled={ending}
          onClick={() => {
            if (paused) recorder.resume();
            else recorder.pause();
            setPaused(!paused);
          }}
        >
          <Icon n={paused ? "mic" : "pause"} />
          {paused ? T("Resume", "再開") : T("Pause", "一時停止")}
        </button>
        {sessionSpeech(session).live && !recorder.listener && (
          <button className="button" disabled={ending || opening || paused} onClick={() => void listen()}>
            {opening ? <span className="spin" aria-hidden="true" /> : <Icon n="text" />}
            {T("Live transcript", "リアルタイム文字起こし")}
          </button>
        )}
        <button className="button primary" disabled={ending} onClick={() => void end(true)}>
          <Icon n="stop" />
          {T("Finish and transcribe", "終了して文字起こし")}
        </button>
        <button
          className="button plain danger"
          disabled={ending}
          onClick={() =>
            show(
              <Confirm
                title={T("Discard this recording?", "この録音を破棄しますか？")}
                action={T("Discard", "破棄")}
                onYes={() => void end(false)}
              >
                {T("This cannot be undone.", "元に戻すことはできません。")}
              </Confirm>,
            )
          }
        >
          {T("Discard", "破棄")}
        </button>
      </div>
      <p className="hint">
        {T(
          "The recording is saved in this browser every few seconds, so closing the tab by accident will not lose it. You can open other pages while it runs.",
          "録音は数秒ごとにこのブラウザに保存されるため、誤ってタブを閉じても失われません。録音中に他のページを開くこともできます。",
        )}
      </p>
    </section>
  );
}
