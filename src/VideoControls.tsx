import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { WRITTEN, type Written } from "../shared/languages";
import { clock } from "../shared/transcript";
import type { Meeting, Segment } from "../shared/meetings";
import type { Bookmark } from "../shared/notes";
import type { Translation } from "../shared/words";
import { translationApi } from "./api/translation";
import type { Media } from "./embed";
import { T } from "./prefs";
import { VideoToggle, type VideoView } from "./RecordingVideo";
import { Icon } from "./ui";

export const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

type Props = {
  bookmark?: (kind: string) => void;
  kinds: { id: string; name: string }[];
  marks: Bookmark[];
  seek: (time: number) => void;
  skip: (seconds: number) => void;
  children: ReactNode;
  media: RefObject<Media | null>;
  segments: Segment[];
  source?: Meeting;
  videoView?: VideoView;
  playing: boolean;
  time: number;
  total: number;
  speed: number;
  toggle: () => void;
  onSpeed: (value: number) => void;
};

export function VideoControls({
  bookmark,
  kinds,
  marks,
  seek,
  skip,
  children,
  media,
  segments,
  source,
  videoView,
  playing,
  time,
  total,
  speed,
  toggle,
  onSpeed,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [theater, setTheater] = useState(false),
    [full, setFull] = useState(false),
    [expanded, setExpanded] = useState(false);
  const [cc, setCC] = useState(false),
    [language, setLanguage] = useState(""),
    [translation, setTranslation] = useState<Translation | null>(null);
  const large = full || expanded,
    inline = !!videoView && !large;
  const [muted, setMuted] = useState(false),
    [idle, setIdle] = useState(false),
    [hasFrame, setHasFrame] = useState(false),
    [failed, setFailed] = useState(false);
  const timer = useRef<number | undefined>(undefined),
    touch = useRef(false);
  const wake = useCallback(() => {
    clearTimeout(timer.current);
    setIdle(false);
    if (playing) timer.current = window.setTimeout(() => setIdle(true), 2600);
  }, [playing]);
  useEffect(() => {
    if (videoView?.hidden) {
      setTheater(false);
      setExpanded(false);
    }
    wake();
    return () => clearTimeout(timer.current);
  }, [wake, theater, large, videoView?.hidden]);
  const translations = source?.translations.filter((t) => t.status === "ready") ?? [];
  const saved = translations.find((t) => t.language === language);
  useEffect(() => {
    const id = source?.id;
    if (!saved || !id) {
      setLanguage("");
      setTranslation(null);
      return;
    }
    if (!cc || (translation?.language === saved.language && translation.at === saved.at)) return;
    let stale = false;
    setFailed(false);
    void translationApi.translation(id, saved.language).then(
      (t) => {
        if (!stale) setTranslation(t);
      },
      () => {
        if (!stale) {
          setFailed(true);
          setLanguage("");
        }
      },
    );
    return () => {
      stale = true;
    };
  }, [cc, saved?.language, saved?.at, source?.id]);

  const fullscreen = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (box.current?.requestFullscreen) await box.current.requestFullscreen();
      else setExpanded(true);
    } catch {
      setExpanded(!document.fullscreenElement);
    }
  };
  useEffect(() => {
    const changed = () => setFull(!!box.current && document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  // Shared links scroll the video and transcript in one pane.
  useEffect(() => {
    if (full || expanded) return;
    const pane = box.current?.closest(".shared-script");
    if (!pane) return;
    const center = () => {
      const line = pane.querySelector("li.now");
      if (line && pane.clientHeight) line.scrollIntoView({ block: "center" });
    };
    const observer = new ResizeObserver(center);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [full, expanded, theater]);

  const mute = () => {
    const video = media.current;
    if (video instanceof HTMLVideoElement) {
      video.muted = !video.muted;
      setMuted(video.muted);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.isComposing ||
        e.repeat ||
        document.querySelector("dialog[open], [role=menu]") ||
        !box.current?.getClientRects().length ||
        (box.current.closest(".stage[inert]") && !["j", "k", "l", "m"].includes(e.key.toLowerCase())) ||
        (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable=true]"))
      )
        return;
      const video = media.current;
      switch (e.key.toLowerCase()) {
        case "k":
          toggle();
          break;
        case "f":
          void fullscreen();
          break;
        case "t":
          if (!document.fullscreenElement && !expanded) setTheater((t) => !t);
          break;
        case "c":
          if (segments.length) setCC((v) => !v);
          break;
        case "m":
          mute();
          break;
        case "escape":
          if (expanded) setExpanded(false);
          else if (!document.fullscreenElement && theater) setTheater(false);
          else return;
          break;
        case "j":
        case "l":
          if (video)
            video.currentTime = Math.max(0, video.currentTime + (e.key.toLowerCase() === "j" ? -10 : 10));
          break;
        default:
          return;
      }
      wake();
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [expanded, theater, media, toggle, segments.length, wake]);

  const line = cc ? segments.findLast((s) => s.start <= time) : undefined;
  const text =
    line && time < line.end
      ? captionAt(
          (translation?.language === language ? translation.lines[line.idx] : null) || line.text,
          (time - line.start) / (line.end - line.start),
        )
      : "";
  const button = (label: string, click: () => void, content: ReactNode, pressed?: boolean) => (
    <button type="button" title={label} aria-label={label} aria-pressed={pressed} onClick={click}>
      {content}
    </button>
  );
  return (
    <div
      className={`cinema${theater ? " theater" : ""}${expanded ? " expanded" : ""}${inline ? " inline-video" : ""}${(playing || inline) && idle ? " idle" : ""}`}
      ref={box}
      onLoadedDataCapture={() => setHasFrame(true)}
      onPointerMove={(e) => {
        if (e.pointerType !== "touch" || e.target instanceof HTMLInputElement) wake();
      }}
      onPointerDown={(e) => {
        touch.current = inline && e.pointerType === "touch" && e.target instanceof HTMLVideoElement;
        if (!touch.current) wake();
      }}
      onClick={(e) => {
        if (!(e.target instanceof HTMLVideoElement)) return;
        // A tap reveals the buttons without interrupting playback.
        if (!touch.current) toggle();
        else if (idle) wake();
        else setIdle(true);
      }}
      onFocus={wake}
    >
      {children}
      {inline && !playing && !hasFrame && (
        <button
          className="video-start"
          type="button"
          aria-label={T("Play video", "動画を再生")}
          onClick={toggle}
        >
          <Icon n="play" size={19} />
        </button>
      )}
      {text && (
        <div className="subtitles">
          <span>{text}</span>
        </div>
      )}
      <div className="transport" role="group" aria-label={T("Video controls", "動画の操作")}>
        <div className="video-scrub">
          {inline && <span>{clock(time)}</span>}
          <div className="video-track">
            {total > 0 && marks.length > 0 && (
              <div className="video-marks">
                {marks.map((mark) => (
                  <button
                    key={mark.id}
                    type="button"
                    style={{ left: Math.min(100, (mark.at * 100) / total) + "%" }}
                    title={clock(mark.at) + " " + mark.note}
                    aria-label={T(
                      `Go to bookmark at ${clock(mark.at)}`,
                      `${clock(mark.at)} のブックマークへ移動`,
                    )}
                    onClick={() => seek(mark.at)}
                  />
                ))}
              </div>
            )}
            <input
              type="range"
              min={0}
              max={total || 1}
              step={0.1}
              value={Math.min(time, total || 1)}
              aria-label={T("Video position", "動画の再生位置")}
              aria-valuetext={clock(time)}
              style={{ "--done": (time / (total || 1)) * 100 + "%" } as React.CSSProperties}
              onChange={(e) => seek(Number(e.target.value))}
            />
          </div>
          {inline && <span>{clock(total)}</span>}
        </div>
        <div className="video-actions">
          {button(
            playing ? T("Pause (K)", "一時停止 (K)") : T("Play (K)", "再生 (K)"),
            toggle,
            <Icon n={playing ? "pause" : "play"} size={inline ? 20 : 16} />,
          )}
          <span className="video-skip">
            {button(
              T("Back 3 seconds", "3秒戻る"),
              () => skip(-3),
              <>
                <Icon n="back3" size={23} />
                <i>3</i>
              </>,
            )}
            {button(
              T("Forward 3 seconds", "3秒進む"),
              () => skip(3),
              <>
                <Icon n="fwd3" size={23} />
                <i>3</i>
              </>,
            )}
          </span>
          {button(
            muted ? T("Unmute (M)", "消音を解除 (M)") : T("Mute (M)", "消音 (M)"),
            mute,
            <svg viewBox="0 0 24 24">
              <path d="M3 9h4l5-4v14l-5-4H3z" />
              <path d={muted ? "m16 9 6 6m0-6-6 6" : "M16 8q4 4 0 8M19 5q7 7 0 14"} />
            </svg>,
          )}
          <span className="elapsed">
            {clock(time)}
            <span> / {clock(total)}</span>
          </span>
          <span className="grow" />
          {bookmark && (
            <label className="video-bookmark">
              <Icon n="mark" size={17} />
              <select
                aria-label={T("Add bookmark", "ブックマークを追加")}
                value=""
                onChange={(e) => {
                  bookmark(e.target.value);
                  e.currentTarget.blur();
                }}
              >
                <option disabled value="">
                  {T("Bookmark as", "ブックマークの種類")}
                </option>
                {kinds.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {segments.length > 0 && button(T("Captions (C)", "字幕 (C)"), () => setCC(!cc), <b>CC</b>, cc)}
          {cc && translations.length > 0 && (
            <label className="video-language">
              {inline && (
                <span aria-hidden="true">
                  {language ? language.toUpperCase() : T("Original", "原文")}
                  <Icon n="down" size={11} />
                </span>
              )}
              <select
                aria-label={T("Caption language", "字幕の言語")}
                value={language}
                onChange={(e) => {
                  setLanguage(e.target.value);
                  e.currentTarget.blur();
                }}
              >
                <option value="">{T("Original", "原文")}</option>
                {translations.map((t) => (
                  <option key={t.language} value={t.language}>
                    {WRITTEN[t.language as Written]?.[1] ?? t.language}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="video-speed">
            {inline && <span aria-hidden="true">{speed}×</span>}
            <select
              aria-label={T("Playback speed", "再生速度")}
              value={speed}
              onChange={(e) => {
                onSpeed(Number(e.target.value));
                e.currentTarget.blur();
              }}
            >
              {speeds.map((n) => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>
          </label>
          {inline && !videoView.hidden && <VideoToggle {...videoView} overlay />}
          {!large &&
            button(
              T("Theater mode (T)", "シアターモード (T)"),
              () => setTheater(!theater),
              <svg viewBox="0 0 24 24">
                <rect x="2" y={theater ? 6 : 5} width="20" height={theater ? 12 : 14} rx="1" />
              </svg>,
              theater,
            )}
          {button(
            large
              ? T("Exit full screen (F)", "全画面表示を終了 (F)")
              : T("Full screen (F)", "全画面表示 (F)"),
            () => void fullscreen(),
            <svg viewBox="0 0 24 24">
              <path
                d={large ? "M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6" : "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"}
              />
            </svg>,
          )}
        </div>
        {failed && cc && (
          <small role="status">
            {T("Could not load captions. Showing the original.", "字幕を読み込めません。原文を表示します。")}
          </small>
        )}
      </div>
    </div>
  );
}

// Segment timestamps give the outer bounds. Split long lines into readable phrases within those bounds.
function captionAt(text: string, fraction: number) {
  if (text.length <= 76) return text;
  const chunks = text.match(/.{1,68}(?:\s|[、。！？])|.{1,68}/gsu) ?? [text];
  return chunks[Math.min(chunks.length - 1, Math.floor(fraction * chunks.length))]?.trim() ?? "";
}
