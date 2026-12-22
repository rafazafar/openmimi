import { memo, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clock, type ExportFormat, exportMeeting, EXPORTS, speakerName } from "../shared/transcript";
import { isWorking, type Language, LANGUAGES, type Meeting, type Segment, type Summary } from "../shared/types";
import { api } from "./api";
import { message } from "./App";
import { LanguagePicker } from "./Start";

type Props = { id: string; name: string | undefined; summaries: boolean; onBack: () => void; onChanged: () => void; onDelete: (name: string) => void };

export function MeetingPage({ id, name, summaries, onBack, onChanged, onDelete }: Props) {
  const [m, setM] = useState<Meeting | null>(null), [problem, setProblem] = useState("");
  const audio = useRef<HTMLAudioElement>(null), [time, setTime] = useState(0);

  const load = useCallback(() => api.get(id).then((x) => { setM(x); document.title = `${x.name} · OpenMimi`; }, (e) => setProblem(message(e))), [id]);
  useEffect(() => { void load(); return () => { document.title = "OpenMimi"; }; }, [load]);
  const working = m !== null && isWorking(m.status);
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 2500);
    return () => { clearInterval(t); onChanged(); };
  }, [working, load, onChanged]);

  /** Runs a change, then shows what the server now holds. */
  const change = useCallback(async (job: Promise<unknown>) => {
    setProblem("");
    try { await job; await load(); onChanged(); return true; } catch (e) { setProblem(message(e)); return false; }
  }, [load, onChanged]);

  const seek = useCallback((t: number) => { const a = audio.current; if (a) { a.currentTime = t; void a.play().catch(() => undefined); } }, []);
  const speakers = useMemo(() => [...new Set(m?.segments.map((s) => s.speaker))].sort((a, b) => a.localeCompare(b, "en", { numeric: true })), [m?.segments]);
  const edit = useCallback((idx: number, c: { text: string; speaker: string }) => change(api.editSegment(id, idx, c)), [change, id]);
  const rename = useCallback((speaker: string, name: string) => change(api.nameSpeaker(id, speaker, name)), [change, id]);

  if (!m) return (
    <section className="meeting">
      <button className="quiet back" onClick={onBack}>All meetings</button>
      {name && <header><h1>{name}</h1></header>}
      {problem ? <div className="notice problem" role="alert"><p>{problem}</p><button onClick={() => { setProblem(""); void load(); }}>Try again</button></div> : <p className="hint" role="status">Loading…</p>}
    </section>
  );
  const current = m.segments.findLastIndex((s) => s.start <= time + 0.05), hasText = m.segments.length > 0;
  const remove = () => { if (confirm(`Delete “${m.name}”, its recording and transcript? This cannot be undone.`)) onDelete(m.name); };

  return (
    <section className="meeting">
      <button className="quiet back" onClick={onBack}>All meetings</button>
      <header>
        <Title name={m.name} onSave={(t) => change(api.rename(id, t))} />
        <p className="meta">{new Date(m.createdAt).toLocaleString([], { dateStyle: "long", timeStyle: "short" })}{m.duration ? ` · ${clock(m.duration)}` : ""} · {LANGUAGES[m.language]}</p>
        <div className="row">
          {hasText && <Export m={m} />}
          {m.status !== "uploading" && !working && <Again language={m.language} onRun={(l) => change(api.transcribe(id, l))} hasText={hasText} />}
          <button className="quiet" onClick={remove}>Delete</button>
        </div>
      </header>
      {problem && <p role="alert" className="notice problem">{problem}</p>}
      {m.error && <p role="alert" className="notice problem">{m.error}</p>}
      {m.status === "uploading" && <p className="notice">This recording has not finished uploading. If it is not uploading in another tab, delete it and try again.</p>}
      {m.status === "transcribing" && <p className="notice" role="status">Transcribing. An hour of audio usually takes a few minutes. You can close this page.</p>}
      {hasText && (
        <div className="reading">
          <aside aria-label="Minutes">
            {m.summary && <Minutes summary={m.summary} segments={m.segments} onSeek={seek} />}
            {m.status === "summarizing" && <p className="hint" role="status">Writing the minutes…</p>}
            {!summaries && !m.summary && <p className="hint">Add OPENAI_API_KEY on the server to get minutes with decisions and action items.</p>}
            {summaries && m.status === "ready" && <button className={m.summary ? "quiet" : ""} onClick={() => void change(api.summarize(id))}>{m.summary ? "Write minutes again" : "Write minutes"}</button>}
          </aside>
          <Transcript m={m} speakers={speakers} current={current} audio={audio} locked={working} onSeek={seek} onEdit={edit} onRename={rename} />
        </div>
      )}
      {m.status !== "uploading" && <Player audio={audio} src={`/api/meetings/${id}/audio`} duration={m.duration} time={time} onTime={setTime} />}
    </section>
  );
}

function Title({ name, onSave }: { name: string; onSave: (t: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = async () => { const t = draft?.trim(); if (t && t !== name) await onSave(t); setDraft(null); };
  if (draft === null) return <h1><button title="Rename" onClick={() => setDraft(name)}>{name}</button></h1>;
  return <input className="title" aria-label="Meeting title" autoFocus maxLength={200} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => void save()}
    onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setDraft(null); }} />;
}

function Export({ m }: { m: Meeting }) {
  const [copied, setCopied] = useState(false), box = useRef<HTMLDetailsElement>(null);
  const download = (format: ExportFormat) => {
    const a = document.createElement("a"), url = URL.createObjectURL(new Blob([exportMeeting(m, format)], { type: "text/plain;charset=utf-8" }));
    a.href = url; a.download = `${m.name.replace(/[/\\:*?"<>|]/g, "-")}.${format}`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (box.current) box.current.open = false;
  };
  return (
    <>
      <button onClick={() => void navigator.clipboard.writeText(exportMeeting(m, "md")).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}><span aria-live="polite">{copied ? "Copied" : "Copy all"}</span></button>
      <details className="menu" ref={box} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}>
        <summary className="button">Download</summary>
        <div>{Object.entries(EXPORTS).map(([k, label]) => <button key={k} onClick={() => download(k as ExportFormat)}>{label}</button>)}</div>
      </details>
    </>
  );
}

function Again({ language, onRun, hasText }: { language: Language; onRun: (l: Language) => Promise<boolean>; hasText: boolean }) {
  const [open, setOpen] = useState(false), [choice, setChoice] = useState(language);
  if (!open) return <button className="quiet" onClick={() => setOpen(true)}>Transcribe again</button>;
  return (
    <form className="again" onSubmit={(e) => { e.preventDefault(); setOpen(false); void onRun(choice); }}>
      <LanguagePicker value={choice} onChange={setChoice} />
      <button className="primary">Transcribe</button><button type="button" className="quiet" onClick={() => setOpen(false)}>Cancel</button>
      {hasText && <p className="hint">This replaces the transcript, including your corrections.</p>}
    </form>
  );
}

function Minutes({ summary, segments, onSeek }: { summary: Summary; segments: Segment[]; onSeek: (t: number) => void }) {
  const at = (idx: number) => { const s = segments[idx]; return s && <button className="time" onClick={() => onSeek(s.start)} aria-label={`Play from ${clock(s.start)}`}>{clock(s.start)}</button>; };
  return (
    <>
      <p className="overview">{summary.overview}</p>
      {summary.actions.length > 0 && <><h2>Action items</h2><ul>{summary.actions.map((a, i) => <li key={i}>{a.text} {(a.owner || a.due) && <span className="meta">{[a.owner, a.due].filter(Boolean).join(", ")}</span>} {at(a.segment)}</li>)}</ul></>}
      {summary.decisions.length > 0 && <><h2>Decisions</h2><ul>{summary.decisions.map((d, i) => <li key={i}>{d.text} {at(d.segment)}</li>)}</ul></>}
      {summary.topics.length > 0 && <><h2>Topics</h2><ul>{summary.topics.map((t, i) => <li key={i}>{t.text} {at(t.segment)}</li>)}</ul></>}
    </>
  );
}

type LineActions = { onSeek: (t: number) => void; onEdit: (idx: number, c: { text: string; speaker: string }) => Promise<boolean>; onRename: (speaker: string, name: string) => Promise<boolean> };
type TranscriptProps = LineActions & { m: Meeting; speakers: string[]; current: number; audio: RefObject<HTMLAudioElement | null>; locked: boolean };

function Transcript({ m, speakers, current, audio, locked, ...actions }: TranscriptProps) {
  const list = useRef<HTMLOListElement>(null), lastScroll = useRef(0);
  useEffect(() => {
    const touched = () => { lastScroll.current = Date.now(); };
    addEventListener("wheel", touched, { passive: true }); addEventListener("touchmove", touched, { passive: true });
    return () => { removeEventListener("wheel", touched); removeEventListener("touchmove", touched); };
  }, []);
  useEffect(() => {
    // Follow playback, but leave the page alone while someone is reading elsewhere or editing.
    if (audio.current?.paused !== false || Date.now() - lastScroll.current < 5000 || list.current?.querySelector("textarea")) return;
    list.current?.children[current]?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [current, audio]);
  return (
    <ol className="transcript" ref={list}>
      {m.segments.map((s, i) => (
        <Line key={s.idx} s={s} name={speakerName(m.speakers, s.speaker)} tone={speakers.indexOf(s.speaker) % 6} repeat={m.segments[i - 1]?.speaker === s.speaker}
          now={i === current} names={m.speakers} speakers={speakers} locked={locked} {...actions} />
      ))}
    </ol>
  );
}

type LineProps = LineActions & { s: Segment; name: string; tone: number; repeat: boolean; now: boolean; names: Record<string, string>; speakers: string[]; locked: boolean };
const Line = memo(function Line({ s, name, tone, repeat, now, names, speakers, locked, onSeek, onEdit, onRename }: LineProps) {
  const [editing, setEditing] = useState<{ text: string; speaker: string } | null>(null), [renaming, setRenaming] = useState<string | null>(null);
  const saveName = async () => { const n = renaming?.trim(); if (n && n !== name) await onRename(s.speaker, n); setRenaming(null); };
  return (
    <li className={`tone-${tone} ${now ? "now" : ""} ${repeat && renaming === null ? "repeat" : ""}`}>
      {renaming !== null
        ? <input className="speaker" aria-label="Speaker name, used for all of their lines" autoFocus maxLength={80} value={renaming} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setRenaming(e.target.value)} onBlur={() => void saveName()}
            onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setRenaming(null); }} />
        : <button className="speaker" disabled={locked} title="Rename this speaker everywhere" onClick={() => setRenaming(name)}>{name}</button>}
      <button className="time" onClick={() => onSeek(s.start)} aria-label={`Play from ${clock(s.start)}`}>{clock(s.start)}</button>
      {editing ? (
        <form onSubmit={async (e) => { e.preventDefault(); if (await onEdit(s.idx, editing)) setEditing(null); }}>
          <textarea aria-label="Transcript text" autoFocus required maxLength={5000} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Escape") setEditing(null); if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form!.requestSubmit(); }} />
          <select aria-label="Speaker of this line" value={editing.speaker} onChange={(e) => setEditing({ ...editing, speaker: e.target.value })}>{speakers.map((x) => <option key={x} value={x}>{speakerName(names, x)}</option>)}</select>
          <button className="primary">Save</button><button type="button" className="quiet" onClick={() => setEditing(null)}>Cancel</button>
        </form>
      ) : <p>{s.text}{!locked && <button className="quiet edit" aria-label={`Edit line at ${clock(s.start)}`} onClick={() => setEditing({ text: s.text, speaker: s.speaker })}>Edit</button>}</p>}
    </li>
  );
});

const SPEEDS = [1, 1.25, 1.5, 2];
function Player({ audio, src, duration, time, onTime }: { audio: RefObject<HTMLAudioElement | null>; src: string; duration: number | null; time: number; onTime: (t: number) => void }) {
  const [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(1), [length, setLength] = useState(0), [broken, setBroken] = useState(false);
  // Browser recordings carry no length of their own, so prefer the one measured during transcription.
  const total = duration ?? length;
  const skip = (by: number) => { const a = audio.current; if (a) a.currentTime = Math.max(0, a.currentTime + by); };
  return (
    <div className="player" role="group" aria-label="Recording">
      <audio ref={audio} src={src} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setBroken(true)}
        onTimeUpdate={(e) => onTime(e.currentTarget.currentTime)} onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration); }} />
      {broken ? <p>This browser cannot play the recording.</p> : <>
        <button className="play" aria-label={playing ? "Pause" : "Play"} onClick={() => { const a = audio.current!; if (a.paused) void a.play(); else a.pause(); }}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">{playing ? <path d="M6 4h4v16H6zM14 4h4v16h-4z" /> : <path d="M7 4l13 8-13 8z" />}</svg>
        </button>
        <button className="quiet" onClick={() => skip(-10)} aria-label="Back 10 seconds">−10s</button>
        <span className="clock">{clock(time)}</span>
        <input type="range" aria-label="Position" aria-valuetext={clock(time)} min={0} max={total || 1} step={0.1} value={Math.min(time, total || 1)} onChange={(e) => { const t = Number(e.target.value); if (audio.current) audio.current.currentTime = t; onTime(t); }} />
        <span className="clock">{clock(total)}</span>
        <button className="quiet" aria-label={`Speed ${speed}, change`} onClick={() => { const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!; setSpeed(next); if (audio.current) audio.current.playbackRate = next; }}>{speed}×</button>
      </>}
    </div>
  );
}
