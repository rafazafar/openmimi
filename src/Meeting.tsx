import { memo, type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { clock, exportMeeting, speakerName } from "../shared/transcript";
import { folderPath, isWorking, type Language, type Meeting, type Segment } from "../shared/types";
import { api } from "./api";
import { AskPanel } from "./Ask";
import { InsightsPanel } from "./Insights";
import { exportItems, save, shareItem, useActions } from "./Library";
import { MinutesPane } from "./Minutes";
import { languageChoices } from "./New";
import { needsAccounts } from "./people";
import { length, message, said, spokenName, T, usePrefs, when, words } from "./prefs";
import { Sidebar } from "./Shell";
import { seenName, useApp } from "./store";
import { Dialog, Empty, Face, FileIcon, Icon, IconButton, type IconName, Link, Menu, type MenuItem, Off, OffIcon, Select, Star, Tabs, useEscape } from "./ui";

/** What is open next to the transcript. The minutes move in with the transcript when something else takes their place. */
type Panel = "ask" | "insights";
type Side = "minutes" | Panel | null;
const PANELS = (): [Panel, IconName, string][] => [["ask", "spark", T("Ask AI", "AIに質問")], ["insights", "pie", T("Insights", "分析")]];

export function MeetingPage({ id }: { id: string }) {
  const { changed, folders, show, version, say } = useApp(), actions = useActions(), { lang } = usePrefs();
  const [m, setM] = useState<Meeting | null>(null), [problem, setProblem] = useState(""), [side, setSide] = useState<Side>("minutes"), [tab, setTab] = useState<"transcript" | "minutes">("transcript"), [nav, setNav] = useState(false);
  const audio = useRef<HTMLAudioElement>(null), start = useRef(Number(/^#t=([\d.]+)$/.exec(location.hash)?.[1] ?? 0)), [time, setTime] = useState(start.current), [jump, setJump] = useState<Jump>({ t: start.current, n: start.current ? 1 : 0 });

  const asked = useRef(0);
  const load = useCallback(() => { const mine = ++asked.current; return api.get(id).then((x) => { if (mine !== asked.current) return; setM(x); setProblem(""); document.title = `${x.name} · OpenMimi`; }, (e) => { if (mine === asked.current) setProblem(message(e)); }); }, [id]);
  useEffect(() => { void load(); }, [load, version]);
  const working = m !== null && isWorking(m.status);
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 2500);
    return () => { clearInterval(t); changed(); };
  }, [working, load, changed]);

  useEscape(nav, () => setNav(false));

  /** Runs a change, then shows what the server now holds. */
  const change = useCallback(async (job: Promise<unknown>) => {
    try { await job; await load(); changed(); return true; } catch (e) { say(message(e), true); return false; }
  }, [load, changed, say]);

  const seek = useCallback((t: number) => { const a = audio.current; if (a) { a.currentTime = t; void a.play().catch(() => undefined); } }, []);
  /** Plays from a moment and brings its line into view, wherever the transcript is hidden. */
  const visit = useCallback((t: number) => { seek(t); setTime(t); setTab("transcript"); setJump((j) => ({ t, n: j.n + 1 })); if (!matchMedia(WIDE).matches) setSide("minutes"); }, [seek]);
  const speakers = useMemo(() => [...new Set(m?.segments.map((s) => s.speaker))].sort((a, b) => a.localeCompare(b, "en", { numeric: true })), [m?.segments]);
  const edit = useCallback((idx: number, c: { text: string; speaker: string }) => change(api.editSegment(id, idx, c)), [change, id]);
  const rename = useCallback((speaker: string, name: string) => change(api.nameSpeaker(id, speaker, name)), [change, id]);

  const name = m?.name ?? seenName(id), path = folders && m ? folderPath(folders, m.folderId) : [], hasText = Boolean(m?.segments.length), edits = m?.level === 2, settled = m !== null && edits && !working && m.status !== "uploading";
  const current = m ? m.segments.findLastIndex((s) => s.start <= time + 0.05) : -1;
  const again = () => show(<AgainDialog language={m!.language} hasText={hasText} onRun={(l) => void change(api.transcribe(id, l))} />);
  const copy = () => void navigator.clipboard.writeText(exportMeeting(m!, "md", words())).then(() => say(T("Transcript and minutes copied.", "文字起こしと議事録をコピーしました。")), () => say(T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"), true));

  const beside = side === "minutes", minutes = m && <MinutesPane m={m} edits={Boolean(edits)} onSeek={seek} onSaved={(s) => setM((x) => x && { ...x, ...s, edited: true })} onReload={() => void load()} run={change} />;
  const wide = useWide(), together = !beside || !wide, panel = PANELS().find(([k]) => k === side), shut = () => setSide("minutes"), tone = (s: string) => speakers.indexOf(s) % 6;
  const panelHead = (more?: ReactNode) => <header><Icon n={panel![1]} /><h2>{panel![2]}</h2>{more}<IconButton icon="x" label={T("Close", "閉じる")} onClick={shut} /></header>;
  return (
    <div className={`meeting ${side ? "" : "no-side"}`}>
      {nav && <div className="scrim" onClick={() => setNav(false)} />}
      <div className={`drawer ${nav ? "open" : ""}`} inert={!nav}><Sidebar /></div>
      <header>
        <IconButton icon="menu" label={T("Menu", "メニュー")} aria-expanded={nav} onClick={() => setNav(!nav)} />
        <div className="about">
          <p className="crumbs"><Icon n="folder" size={14} /><Link to="/records">{T("All Records", "すべての記録")}</Link>{path.map((f) => <span key={f.id}><Icon n="right" size={12} /><Link to={`/folders/${f.id}`}>{f.name}</Link></span>)}</p>
          <div className="title">{m && edits ? <Title name={m.name} onSave={(t) => change(api.rename(id, t))} /> : <h1>{name}</h1>}
            {m && <p className="meta"><FileIcon type={m.contentType} /><span>{when(m.createdAt)}</span>{m.duration !== null && <span>{length(m.duration)}</span>}<span>{spokenName(m.language)}</span></p>}</div>
        </div>
        {m && <div className="toolbar" role="toolbar" aria-label={T("Record actions", "記録の操作")}>
          <IconButton icon="panel" label={beside ? T("Show minutes in a tab", "議事録をタブで表示") : T("Show minutes on the side", "議事録を横に表示")} aria-pressed={beside} className="wide-only" onClick={() => setSide(beside ? null : "minutes")} />
          <Star on={m.starred} className="wide-only" onChange={(on) => void change(api.star("meetings", id, on))} />
          {actions.share ? <button type="button" className="button wide-only" onClick={() => actions.share!("meetings", m)}><Icon n="share" />{T("Share", "共有")}</button> : <Off className="button wide-only" label={T("Share", "共有")} why={needsAccounts()}><Icon n="share" />{T("Share", "共有")}</Off>}
          <Off className="button wide-only" label={T("Find & replace", "検索と置換")}><Icon n="replace" />{T("Find & replace", "検索と置換")}</Off>
          <OffIcon icon="clip" label={T("Attachments", "添付ファイル")} className="wide-only" />
          {hasText && <Menu label={T("Download", "ダウンロード")} items={exportItems((f) => save(m.name, f, exportMeeting(m, f, words())))}><IconButton icon="download" label={T("Download", "ダウンロード")} /></Menu>}
          {edits && <IconButton icon="folderMove" label={T("Move to Folder", "フォルダに移動")} onClick={() => actions.askMove([m])} />}
          <OffIcon icon="translate" label={T("Translate", "翻訳")} className="wide-only" />
          <Menu label={T("More", "その他")} items={[
            edits && { label: T("Rename", "名前を変更"), icon: "edit", run: () => actions.rename(m) }, edits && { label: T("Move to Folder", "フォルダに移動"), icon: "folderMove", run: () => actions.askMove([m]) }, { label: m.starred ? T("Remove star", "スターを外す") : T("Star", "スターを付ける"), icon: "star", run: () => void change(api.star("meetings", id, !m.starred)) },
            ...PANELS().map(([k, icon, label]): MenuItem => ({ label, icon, run: () => setSide(k) })), null, hasText && { label: T("Copy all", "すべてコピー"), icon: "copy", run: copy }, settled && { label: T("Re-transcribe", "再度文字起こし"), icon: "redo", run: again }, null,
            shareItem(actions, "meetings", m), { label: T("Find & replace", "検索と置換"), icon: "replace" }, { label: T("Translate", "翻訳"), icon: "translate" }, null,
            edits && { label: T("Delete", "削除"), icon: "trash", danger: true, run: () => actions.remove([m]) }]}><IconButton icon="more" label={T("More", "その他")} /></Menu>
        </div>}
      </header>

      {problem && <div className="notice bad" role="alert"><Icon n="alert" /><p>{problem}</p><button className="button" onClick={() => { setProblem(""); void load(); }}>{T("Try again", "再試行")}</button></div>}
      {m?.error && <div className="notice bad" role="alert"><Icon n="alert" /><p>{said(m.error)}</p></div>}
      {m?.status === "uploading" && <div className="notice"><Icon n="cloud" /><p>{T("This recording has not finished uploading. If it is not uploading in another tab, delete it and try again.", "この録音のアップロードは完了していません。別のタブでアップロード中でなければ、削除してやり直してください。")}</p></div>}

      <div className="desk">
        <section className={`card script ${together && tab === "minutes" ? "showing-minutes" : ""}`} aria-label={together && tab === "minutes" ? T("Minutes", "議事録") : T("Transcript", "文字起こし")}>
          {together && <Tabs value={tab} onChange={setTab} label={T("View", "表示")} options={[["transcript", T("Transcript", "文字起こし")], ["minutes", T("Minutes", "議事録")]]} />}
          {together && tab === "minutes" ? <div className="minutes">{minutes}</div> :           !m ? !problem && <div className="skeleton lines" role="status" aria-label={T("Loading", "読み込み中")}>{Array.from({ length: 5 }, (_, i) => <i key={i} />)}</div> : <>
            <div className="by"><span>{T("Transcript by", "文字起こし:")} <b>ElevenLabs Scribe v3</b></span>{settled && <button type="button" className="link" onClick={again}><Icon n="redo" size={14} />{T("Re-transcribe", "再度文字起こし")}</button>}{!edits ? <small>{T("View only", "閲覧のみ")}</small> : hasText && !working && <small>{T("Double-click the transcript to edit", "ダブルクリックで編集できます")}</small>}</div>
            {m.status === "transcribing" && <div className="waiting" role="status"><span className="spin" aria-hidden="true" /><b>{T("Transcribing", "文字起こし中")}</b><p>{T("An hour of audio usually takes a few minutes. You can close this page.", "1時間の音声なら、通常は数分で完了します。このページを閉じても問題ありません。")}</p></div>}
            {m.status === "failed" && !hasText && <Empty art="wave" title={T("No transcript", "文字起こしはありません")}>{T("Transcribing this recording failed. You can try again, or delete it.", "この録音の文字起こしに失敗しました。もう一度試すか、削除してください。")}</Empty>}
            {hasText && <Transcript m={m} speakers={speakers} current={current} audio={audio} jump={jump} locked={working || !edits} lang={lang} onSeek={seek} onEdit={edit} onRename={rename} />}
          </>}
        </section>
        {panel && m && <aside className="side-panel" aria-label={panel[2]}>
          {side === "ask" ? <AskPanel m={m} onSeek={visit} tools={panelHead} /> : panelHead()}
          {side === "insights" && <InsightsPanel m={m} tone={tone} edits={Boolean(settled)} onSeek={visit} run={change} />}
        </aside>}
        {!together && <aside className="minutes" aria-label={T("Minutes", "議事録")}>{minutes}</aside>}
        <div className="rail" role="toolbar" aria-orientation="vertical" aria-label={T("Panels", "パネル")}>{PANELS().map(([k, icon, label]) => <IconButton key={k} icon={icon} label={label} aria-pressed={side === k} onClick={() => setSide(side === k ? "minutes" : k)} />)}<OffIcon icon="mark" label={T("Bookmarks", "ブックマーク")} /><OffIcon icon="comment" label={T("Comments", "コメント")} /></div>
        {m && m.status !== "uploading" && <Player audio={audio} src={`/api/meetings/${id}/audio`} duration={m.duration} start={start.current} time={time} onTime={setTime} />}
      </div>
    </div>
  );
}

/** Wide enough for the minutes to sit next to the transcript. */
const WIDE = "(min-width: 821px)";
const useWide = () => useSyncExternalStore((f) => { const q = matchMedia(WIDE); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, () => matchMedia(WIDE).matches);

function Title({ name, onSave }: { name: string; onSave: (t: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const store = async () => { const t = draft?.trim(); if (t && t !== name) await onSave(t); setDraft(null); };
  if (draft === null) return <h1><button type="button" title={T("Rename", "名前を変更")} onClick={() => setDraft(name)}>{name}</button></h1>;
  return <input className="title-input" aria-label={T("Title", "タイトル")} autoFocus maxLength={200} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => void store()}
    onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setDraft(null); }} />;
}

function AgainDialog({ language, hasText, onRun }: { language: Language; hasText: boolean; onRun: (l: Language) => void }) {
  const { show } = useApp(), [choice, setChoice] = useState(language);
  return (
    <Dialog title={T("Re-transcribe", "再度文字起こし")} onClose={() => show(null)} onSubmit={() => { show(null); onRun(choice); }}
      actions={<><button type="button" className="button" onClick={() => show(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary">{T("Transcribe", "文字起こしを開始")}</button></>}>
      <label className="field"><span>{T("Spoken language", "話されている言語")}</span><Select value={choice} options={languageChoices()} onChange={setChoice} /></label>
      {hasText && <p className="hint">{T("This replaces the transcript, including your corrections.", "修正した内容も含めて、現在の文字起こしは置き換えられます。")}</p>}
    </Dialog>
  );
}

type LineActions = { onSeek: (t: number) => void; onEdit: (idx: number, c: { text: string; speaker: string }) => Promise<boolean>; onRename: (speaker: string, name: string) => Promise<boolean> };
/** A moment to scroll to. `n` goes up each time, so the same moment can be visited twice. */
type Jump = { t: number; n: number };
type TranscriptProps = LineActions & { m: Meeting; speakers: string[]; current: number; jump: Jump; audio: RefObject<HTMLAudioElement | null>; locked: boolean; lang: string };

function Transcript({ m, speakers, current, jump, audio, ...rest }: TranscriptProps) {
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
  useEffect(() => {
    const i = jump.n ? m.segments.findLastIndex((s) => s.start <= jump.t + 0.05) : -1;
    if (i >= 0) list.current?.children[i]?.scrollIntoView({ block: "center" });
  }, [jump]);
  return (
    <ol className="transcript" ref={list}>
      {m.segments.map((s, i) => <Line key={s.idx} s={s} name={speakerName(m.speakers, s.speaker, words())} tone={speakers.indexOf(s.speaker) % 6} now={i === current} names={m.speakers} speakers={speakers} {...rest} />)}
    </ol>
  );
}

/** `lang` is only here so that a change of interface language redraws the line. */
type LineProps = LineActions & { s: Segment; name: string; tone: number; now: boolean; names: Record<string, string>; speakers: string[]; locked: boolean; lang: string };
const Line = memo(function Line({ s, name, tone, now, names, speakers, locked, onSeek, onEdit, onRename }: LineProps) {
  const [editing, setEditing] = useState<{ text: string; speaker: string } | null>(null), [renaming, setRenaming] = useState<string | null>(null);
  const saveName = async () => { const n = renaming?.trim(); if (n && n !== name) await onRename(s.speaker, n); setRenaming(null); };
  const open = () => { if (!locked) setEditing({ text: s.text, speaker: s.speaker }); };
  return (
    <li className={`tone-${tone} ${now ? "now" : ""}`}>
      <div className="who">
        <Face />
        {renaming !== null
          ? <input className="speaker" aria-label={T("Speaker name, used for all of their lines", "話者名（この話者のすべての発言に反映）")} autoFocus maxLength={80} value={renaming} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setRenaming(e.target.value)} onBlur={() => void saveName()}
              onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setRenaming(null); }} />
          : <button type="button" className="speaker" disabled={locked} title={T("Rename this speaker everywhere", "この話者の名前をまとめて変更")} onClick={() => setRenaming(name)}>{name}</button>}
        <button type="button" className="time" onClick={() => onSeek(s.start)} aria-label={T(`Play from ${clock(s.start)}`, `${clock(s.start)} から再生`)}>{clock(s.start)}</button>
        {!locked && !editing && <button type="button" className="edit" aria-label={T(`Edit line at ${clock(s.start)}`, `${clock(s.start)} の行を編集`)} onClick={open}><Icon n="edit" size={14} />{T("Edit", "編集")}</button>}
      </div>
      {editing ? (
        <form onSubmit={async (e) => { e.preventDefault(); if (await onEdit(s.idx, editing)) setEditing(null); }}>
          <textarea aria-label={T("Transcript text", "文字起こしの本文")} autoFocus required maxLength={5000} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Escape") setEditing(null); if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form!.requestSubmit(); }} />
          <Select aria-label={T("Speaker of this line", "この行の話者")} value={editing.speaker} onChange={(speaker) => setEditing({ ...editing, speaker })} options={speakers.map((x) => [x, speakerName(names, x, words())] as const)} />
          <button type="button" className="button" onClick={() => setEditing(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary">{T("Save", "保存")}</button>
        </form>
      ) : <p onDoubleClick={open}>{s.text}</p>}
    </li>
  );
});

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];
function Player({ audio, src, duration, start, time, onTime }: { start: number; audio: RefObject<HTMLAudioElement | null>; src: string; duration: number | null; time: number; onTime: (t: number) => void }) {
  const [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(1), [measured, setMeasured] = useState(0), [broken, setBroken] = useState(false);
  // Browser recordings carry no length of their own, so prefer the one measured during transcription.
  const total = duration ?? measured;
  const skip = (by: number) => { const a = audio.current; if (a) a.currentTime = Math.max(0, a.currentTime + by); };
  const toggle = useCallback(() => { const a = audio.current; if (!a) return; if (a.paused) void a.play().catch(() => undefined); else a.pause(); }, [audio]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.altKey && e.code === "Space" && !document.querySelector("dialog[open]")) { e.preventDefault(); toggle(); } };
    addEventListener("keydown", key); return () => removeEventListener("keydown", key);
  }, [toggle]);
  return (
    <div className="player" role="group" aria-label={T("Recording", "録音")}>
      <audio ref={audio} src={src} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setBroken(true)}
        onTimeUpdate={(e) => onTime(e.currentTarget.currentTime)} onLoadedMetadata={(e) => { if (start && !e.currentTarget.currentTime) e.currentTarget.currentTime = start; if (Number.isFinite(e.currentTarget.duration)) setMeasured(e.currentTarget.duration); }} />
      {broken ? <p>{T("This browser cannot play the recording.", "このブラウザでは録音を再生できません。")}</p> : <>
        <input type="range" aria-label={T("Position", "再生位置")} aria-valuetext={clock(time)} min={0} max={total || 1} step={0.1} value={Math.min(time, total || 1)} style={{ "--done": `${(Math.min(time, total || 1) / (total || 1)) * 100}%` } as React.CSSProperties} onChange={(e) => { const t = Number(e.target.value); if (audio.current) audio.current.currentTime = t; onTime(t); }} />
        <div className="ends"><span>{clock(time)}</span><span>{clock(total)}</span></div>
        <div className="keys">
          <Menu label={T("Speed", "再生速度")} align="start" items={SPEEDS.map((x) => ({ label: `${x}x`, on: x === speed, run: () => { setSpeed(x); if (audio.current) audio.current.playbackRate = x; } }))}><button type="button" className="speed" aria-label={T(`Speed ${speed}`, `再生速度 ${speed}`)}>{speed}x<Icon n="down" size={12} /></button></Menu>
          <button type="button" className="skip" onClick={() => skip(-3)} aria-label={T("Back 3 seconds", "3秒戻る")}><Icon n="back3" size={26} /><i aria-hidden="true">3</i></button>
          <button type="button" className="play" onClick={toggle}><Icon n={playing ? "pause" : "play"} size={14} />{playing ? T("Pause", "一時停止") : T("Play", "再生")}</button>
          <button type="button" className="skip" onClick={() => skip(3)} aria-label={T("Forward 3 seconds", "3秒進む")}><Icon n="fwd3" size={26} /><i aria-hidden="true">3</i></button>
          <OffIcon icon="mark" label={T("Bookmark this moment", "この場面をブックマーク")} />
        </div>
      </>}
    </div>
  );
}
