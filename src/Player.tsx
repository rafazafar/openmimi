import { type RefObject, type SyntheticEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Bookmark } from "../shared/notes";
import { clock } from "../shared/transcript";
import { embedAddress, type Media, steer } from "./embed";
import { type Kinds, kindItems, manageKinds } from "./Notes";
import { T } from "./prefs";
import { Icon, IconButton, Menu } from "./ui";
import type { Meeting, Segment } from "../shared/meetings";
import type { Summary } from "../shared/minutes";
import { VideoControls, speeds } from "./VideoControls";
import { VideoToggle, type VideoView } from "./RecordingVideo";
import { Timeline } from "./Timeline";

export function Player({
  segments,
  summary,
  captionSource,
  audio,
  src,
  embed,
  stage,
  videoView,
  onNoPicture,
  duration,
  start,
  time,
  onTime,
  marks,
  kinds,
  onBookmark,
}: {
  segments: Segment[];
  summary: Summary | null;
  captionSource?: Meeting;
  start: number;
  marks: Bookmark[];
  kinds: Pick<Kinds, "of" | "all">;
  /** Missing for people who cannot change the record. */ onBookmark?: (at: number, kind: string) => void;
  audio: RefObject<Media | null>;
  src: string | null;
  /** A video on another site to play instead of a file. */ embed: {
    site: "youtube" | "tiktok";
    video: string;
  } | null;
  /** Where a picture goes. null: there is none. */ stage: HTMLElement | null;
  videoView?: VideoView;
  onNoPicture: () => void;
  duration: number | null;
  time: number;
  onTime: (t: number) => void;
}) {
  const [playing, setPlaying] = useState(false),
    [speed, setSpeed] = useState(1),
    [measured, setMeasured] = useState(0),
    [broken, setBroken] = useState(false);
  // Browser recordings carry no length of their own, so prefer the one measured during transcription.
  const total = measured || duration || 0;
  const rate = (x: number) => {
    setSpeed(x);
    if (audio.current) audio.current.playbackRate = x;
  };
  const [kind, setKind] = useState("key"),
    mark = (k: string) => {
      setKind(k);
      onBookmark?.(audio.current?.currentTime ?? time, k);
    };
  const seek = (t: number) => {
    if (audio.current) audio.current.currentTime = t;
    onTime(t);
  };
  const skip = (by: number) => {
    if (audio.current) seek(Math.min(total || Infinity, Math.max(0, audio.current.currentTime + by)));
  };
  const toggle = useCallback(() => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => undefined);
    else a.pause();
  }, [audio]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.altKey && e.code === "Space" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        toggle();
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [toggle]);
  const frame = useRef<HTMLIFrameElement>(null),
    hold = useCallback(
      (e: HTMLMediaElement | null) => {
        audio.current = e;
      },
      [audio],
    );
  const heard = {
    preload: "metadata",
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onError: () => setBroken(true),
    onTimeUpdate: (e: SyntheticEvent<HTMLMediaElement>) => onTime(e.currentTarget.currentTime),
    onLoadedMetadata: (e: SyntheticEvent<HTMLMediaElement>) => {
      const m = e.currentTarget;
      if (start && !m.currentTime) m.currentTime = start;
      if (Number.isFinite(m.duration)) setMeasured(m.duration);
      if (m instanceof HTMLVideoElement && !m.videoWidth) onNoPicture();
    },
  } as const;
  useEffect(() => {
    if (!embed || !frame.current) return;
    const { media, release } = steer(
      embed.site,
      frame.current,
      { onTime, onPlaying: setPlaying, onLength: setMeasured },
      start,
    );
    audio.current = media;
    return () => {
      release();
      audio.current = null;
    };
  }, [embed?.video, stage]);
  return (
    <div className={broken ? "player broken" : "player"} role="group" aria-label={T("Recording", "録音")}>
      {embed
        ? stage &&
          createPortal(
            <iframe
              ref={frame}
              src={embedAddress(embed.site, embed.video)}
              className={embed.site}
              title={T("Video", "動画")}
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
            />,
            stage,
          )
        : src &&
          (stage ? (
            createPortal(
              <VideoControls
                media={audio}
                segments={segments}
                source={captionSource}
                videoView={videoView}
                playing={playing}
                time={time}
                total={total}
                speed={speed}
                toggle={toggle}
                onSpeed={rate}
                bookmark={onBookmark ? mark : undefined}
                kinds={kinds.all}
                marks={marks}
                seek={seek}
                skip={skip}
              >
                <video ref={hold} src={src} playsInline {...heard} />
              </VideoControls>,
              stage,
            )
          ) : (
            <audio ref={hold} src={src} {...heard} />
          ))}
      {videoView && <VideoToggle {...videoView} />}
      {broken ? (
        <p>{T("This browser cannot play the recording.", "このブラウザでは録音を再生できません。")}</p>
      ) : (
        <>
          <Timeline src={src} segments={segments} summary={summary} time={time} total={total} seek={seek} />
          {total > 0 && marks.length > 0 && (
            <div className="ticks">
              {marks.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`c-${kinds.of(b.kind).color}`}
                  style={{ left: `${Math.min(1, b.at / total) * 100}%` }}
                  title={[clock(b.at), kinds.of(b.kind).name, b.note].filter(Boolean).join(" · ")}
                  aria-label={T(`Go to bookmark at ${clock(b.at)}`, `${clock(b.at)} のブックマークへ移動`)}
                  onClick={() => seek(b.at)}
                />
              ))}
            </div>
          )}
          <div className="ends">
            <span>{clock(time)}</span>
            <span>{clock(total)}</span>
          </div>
          <div className="keys">
            <Menu
              label={T("Speed", "再生速度")}
              align="start"
              items={speeds.map((x) => ({ label: `${x}x`, on: x === speed, run: () => rate(x) }))}
            >
              <button type="button" className="speed" aria-label={T(`Speed ${speed}`, `再生速度 ${speed}`)}>
                {speed}x<Icon n="down" size={12} />
              </button>
            </Menu>
            <button
              type="button"
              className="skip"
              onClick={() => skip(-3)}
              aria-label={T("Back 3 seconds", "3秒戻る")}
            >
              <Icon n="back3" size={26} />
              <i aria-hidden="true">3</i>
            </button>
            <button type="button" className="play" onClick={toggle}>
              <Icon n={playing ? "pause" : "play"} size={14} />
              {playing ? T("Pause", "一時停止") : T("Play", "再生")}
            </button>
            <button
              type="button"
              className="skip"
              onClick={() => skip(3)}
              aria-label={T("Forward 3 seconds", "3秒進む")}
            >
              <Icon n="fwd3" size={26} />
              <i aria-hidden="true">3</i>
            </button>
            {onBookmark ? (
              <span className="split">
                <IconButton
                  icon="mark"
                  label={T(
                    `Bookmark this moment as ${kinds.of(kind).name}`,
                    `この場面を「${kinds.of(kind).name}」としてブックマーク`,
                  )}
                  className={`flag c-${kinds.of(kind).color}`}
                  onClick={() => mark(kind)}
                />
                <Menu
                  label={T("Bookmark as", "ブックマークの種類")}
                  items={[...kindItems(kinds, mark), null, manageKinds()]}
                >
                  <IconButton
                    icon="down"
                    size={12}
                    label={T("Choose a bookmark", "ブックマークの種類を選択")}
                  />
                </Menu>
              </span>
            ) : (
              <span className="split" />
            )}
          </div>
        </>
      )}
    </div>
  );
}
