import { useEffect, useRef, useState } from "react";
import { clock } from "../shared/transcript";
import { type Language, LANGUAGES } from "../shared/types";
import { canShareSound, type Recorder } from "./recorder";

export function LanguagePicker({ value, onChange, disabled }: { value: Language; onChange: (l: Language) => void; disabled?: boolean }) {
  return (
    <label className="field">Spoken language
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Language)}>
        {Object.entries(LANGUAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  );
}

type StartProps = { language: Language; onLanguage: (l: Language) => void; disabled: boolean; onRecord: (s: { mic: boolean; tab: boolean }) => Promise<void>; onFile: (f: File) => void };

export function Start({ language, onLanguage, disabled, onRecord, onFile }: StartProps) {
  const [source, setSource] = useState("mic"), [starting, setStarting] = useState(false);
  const off = disabled || starting;
  return (
    <section className="start">
      <h1>New meeting</h1>
      <LanguagePicker value={language} onChange={onLanguage} disabled={off} />
      <div className="ways">
        <div>
          <h2>Record now</h2>
          <fieldset disabled={off}>
            <legend>What to record</legend>
            <label><input type="radio" name="source" checked={source === "mic"} onChange={() => setSource("mic")} /> Microphone, for a meeting in the room</label>
            {canShareSound && <label><input type="radio" name="source" checked={source === "both"} onChange={() => setSource("both")} /> Microphone and a browser tab, for an online call</label>}
            {canShareSound && <label><input type="radio" name="source" checked={source === "tab"} onChange={() => setSource("tab")} /> A browser tab only</label>}
          </fieldset>
          {source !== "mic" && <p className="hint">Next, choose the tab with the call and turn on “Also share tab audio”. Wear headphones so voices are not recorded twice.</p>}
          <button className="record" disabled={off} onClick={async () => { setStarting(true); await onRecord({ mic: source !== "tab", tab: source !== "mic" }); setStarting(false); }}>Start recording</button>
        </div>
        <div>
          <h2>Use a file</h2>
          <p>Audio or video, up to 4 GB. You can also drop it anywhere on this page.</p>
          <label className={`button ${off ? "off" : ""}`}>Choose a file
            <input type="file" accept="audio/*,video/*,.m4a,.opus,.flac" disabled={off} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
          </label>
        </div>
      </div>
      <p className="hint">Tell everyone in the meeting that you are recording.</p>
    </section>
  );
}

export function Recording({ recorder, onFinish }: { recorder: Recorder; onFinish: (keep: boolean) => Promise<void> }) {
  const [seconds, setSeconds] = useState(() => recorder.seconds()), [paused, setPaused] = useState(false), [ending, setEnding] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null), levels = useRef<number[]>([]);
  useEffect(() => {
    const t = setInterval(() => {
      setSeconds(recorder.seconds());
      if (!paused) levels.current.push(recorder.level());
      const el = canvas.current; if (!el) return;
      const g = el.getContext("2d")!, dpr = devicePixelRatio, w = el.clientWidth, h = el.clientHeight, step = 5, fit = Math.floor(w / step);
      levels.current = levels.current.slice(-fit);
      if (el.width !== w * dpr) { el.width = w * dpr; el.height = h * dpr; }
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = getComputedStyle(el).color;
      levels.current.forEach((v, i) => { const bar = Math.max(2, v * h); g.fillRect(w - (levels.current.length - i) * step, (h - bar) / 2, 3, bar); });
    }, 100);
    return () => clearInterval(t);
  }, [recorder, paused]);
  const end = async (keep: boolean) => { setEnding(true); await onFinish(keep); };
  return (
    <section className="recording">
      <h1>{paused ? "Paused" : "Recording"}</h1>
      <p className="timer" role="timer">{clock(seconds)}</p>
      <canvas ref={canvas} aria-hidden="true" className={paused ? "paused" : ""} />
      <div className="row">
        <button className="primary" disabled={ending} onClick={() => void end(true)}>Finish and transcribe</button>
        <button disabled={ending} onClick={() => { if (paused) recorder.resume(); else recorder.pause(); setPaused(!paused); }}>{paused ? "Resume" : "Pause"}</button>
        <button className="quiet" disabled={ending} onClick={() => { if (confirm("Throw this recording away? It cannot be recovered.")) void end(false); }}>Discard</button>
      </div>
      <p className="hint">The recording is saved in this browser every few seconds, so closing the tab by accident will not lose it.</p>
    </section>
  );
}
