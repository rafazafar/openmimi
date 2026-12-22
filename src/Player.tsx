import { type RefObject, type SyntheticEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Bookmark } from "../shared/notes";
import { clock } from "../shared/transcript";
import { embedAddress, type Media, steer } from "./embed";
import { type Kinds, kindItems, manageKinds } from "./Notes";
import { T } from "./prefs";
import { Icon, IconButton, Menu } from "./ui";

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];
export function Player({ audio, src, embed, stage, onNoPicture, duration, start, time, onTime, marks, kinds, onBookmark }: { start: number; marks: Bookmark[]; kinds: Pick<Kinds, "of" | "all">; /** Missing for people who cannot change the record. */ onBookmark?: (at: number, kind: string) => void; audio: RefObject<Media | null>; src: string | null; /** A video on another site to play instead of a file. */ embed: { site: "youtube" | "tiktok"; video: string } | null; /** Where a picture goes. null: there is none. */ stage: HTMLElement | null; onNoPicture: () => void; duration: number | null; time: number; onTime: (t: number) => void }) {
  const [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(1), [measured, setMeasured] = useState(0), [broken, setBroken] = useState(false);
  // Browser recordings carry no length of their own, so prefer the one measured during transcription.
  const total = duration ?? measured;
  const [kind, setKind] = useState("key"), mark = (k: string) => { setKind(k); onBookmark?.(audio.current?.currentTime ?? time, k); };
  const skip = (by: number) => { const a = audio.current; if (a) a.currentTime = Math.max(0, a.currentTime + by); };
  const toggle = useCallback(() => { const a = audio.current; if (!a) return; if (a.paused) void a.play().catch(() => undefined); else a.pause(); }, [audio]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.altKey && e.code === "Space" && !document.querySelector("dialog[open]")) { e.preventDefault(); toggle(); } };
    addEventListener("keydown", key); return () => removeEventListener("keydown", key);
  }, [toggle]);
  const frame = useRef<HTMLIFrameElement>(null), hold = useCallback((e: HTMLMediaElement | null) => { audio.current = e; }, [audio]);
  const heard = { preload: "metadata", onPlay: () => setPlaying(true), onPause: () => setPlaying(false), onError: () => setBroken(true), onTimeUpdate: (e: SyntheticEvent<HTMLMediaElement>) => onTime(e.currentTarget.currentTime),
    onLoadedMetadata: (e: SyntheticEvent<HTMLMediaElement>) => { const m = e.currentTarget; if (start && !m.currentTime) m.currentTime = start; if (Number.isFinite(m.duration)) setMeasured(m.duration); if (m instanceof HTMLVideoElement && !m.videoWidth) onNoPicture(); } } as const;
  useEffect(() => {
    if (!embed || !frame.current) return;
    const { media, release } = steer(embed.site, frame.current, { onTime, onPlaying: setPlaying, onLength: setMeasured }, start);
    audio.current = media; return () => { release(); audio.current = null; };
  }, [embed?.video, stage]);
  return (
    <div className="player" role="group" aria-label={T("Recording", "録音")}>
      {embed ? stage && createPortal(<iframe ref={frame} src={embedAddress(embed.site, embed.video)} className={embed.site} title={T("Video", "動画")} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" />, stage)
        : src && (stage ? createPortal(<video ref={hold} src={src} playsInline onClick={toggle} {...heard} />, stage) : <audio ref={hold} src={src} {...heard} />)}
      {broken ? <p>{T("This browser cannot play the recording.", "このブラウザでは録音を再生できません。")}</p> : <>
        <input type="range" aria-label={T("Position", "再生位置")} aria-valuetext={clock(time)} min={0} max={total || 1} step={0.1} value={Math.min(time, total || 1)} style={{ "--done": `${(Math.min(time, total || 1) / (total || 1)) * 100}%` } as React.CSSProperties} onChange={(e) => { const t = Number(e.target.value); if (audio.current) audio.current.currentTime = t; onTime(t); }} />
        {total > 0 && marks.length > 0 && <div className="ticks">{marks.map((b) => <button key={b.id} type="button" className={`c-${kinds.of(b.kind).color}`} style={{ left: `${Math.min(1, b.at / total) * 100}%` }} title={[clock(b.at), kinds.of(b.kind).name, b.note].filter(Boolean).join(" · ")} aria-label={T(`Go to bookmark at ${clock(b.at)}`, `${clock(b.at)} のブックマークへ移動`)} onClick={() => { if (audio.current) audio.current.currentTime = b.at; onTime(b.at); }} />)}</div>}
        <div className="ends"><span>{clock(time)}</span><span>{clock(total)}</span></div>
        <div className="keys">
          <Menu label={T("Speed", "再生速度")} align="start" items={SPEEDS.map((x) => ({ label: `${x}x`, on: x === speed, run: () => { setSpeed(x); if (audio.current) audio.current.playbackRate = x; } }))}><button type="button" className="speed" aria-label={T(`Speed ${speed}`, `再生速度 ${speed}`)}>{speed}x<Icon n="down" size={12} /></button></Menu>
          <button type="button" className="skip" onClick={() => skip(-3)} aria-label={T("Back 3 seconds", "3秒戻る")}><Icon n="back3" size={26} /><i aria-hidden="true">3</i></button>
          <button type="button" className="play" onClick={toggle}><Icon n={playing ? "pause" : "play"} size={14} />{playing ? T("Pause", "一時停止") : T("Play", "再生")}</button>
          <button type="button" className="skip" onClick={() => skip(3)} aria-label={T("Forward 3 seconds", "3秒進む")}><Icon n="fwd3" size={26} /><i aria-hidden="true">3</i></button>
          {onBookmark ? <span className="split"><IconButton icon="mark" label={T(`Bookmark this moment as ${kinds.of(kind).name}`, `この場面を「${kinds.of(kind).name}」としてブックマーク`)} className={`flag c-${kinds.of(kind).color}`} onClick={() => mark(kind)} />
            <Menu label={T("Bookmark as", "ブックマークの種類")} items={[...kindItems(kinds, mark), null, manageKinds()]}><IconButton icon="down" size={12} label={T("Choose a bookmark", "ブックマークの種類を選択")} /></Menu></span> : <span className="split" />}
        </div>
      </>}
    </div>
  );
}
