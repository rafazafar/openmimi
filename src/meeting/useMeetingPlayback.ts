import { useCallback, useMemo, useRef, useState } from "react";
import { readLink } from "../../shared/links";
import type { Meeting } from "../../shared/meetings";
import type { Media } from "../embed";
import type { Jump } from "../Transcript";
import { useMedia, useWide } from "../ui";

export function useMeetingPlayback(m: Meeting | null) {
  const audio = useRef<Media>(null),
    start = useRef(Number(/^#t=([\d.]+)$/.exec(location.hash)?.[1] ?? 0)),
    [time, setTime] = useState(start.current),
    [following, setFollowing] = useState(true),
    [jump, setJump] = useState<Jump>({ t: start.current, n: start.current ? 1 : 0 });

  const link = m?.link ? readLink(m.link) : null,
    embed = useMemo(
      () =>
        m && !m.stored && link && link.kind !== "file" && link.video
          ? { site: link.kind, video: link.video }
          : null,
      [m?.stored, m?.link],
    );
  const [stage, setStage] = useState<HTMLElement | null>(null),
    [flat, setFlat] = useState(false),
    [videoHidden, setVideoHidden] = useState(false),
    picture =
      m !== null &&
      m.status !== "uploading" &&
      !flat &&
      (embed !== null || (m.stored && m.contentType.startsWith("video/")));
  const narrow = useMedia("(max-width: 599px)"),
    compactTools = picture && narrow;
  const videoColumns = useMedia("(min-width: 961px)");
  const wide = useWide() && (!picture || videoColumns);
  const seek = useCallback((t: number) => {
    setFollowing(true);
    const a = audio.current;
    if (a) {
      a.currentTime = t;
      void a.play().catch(() => undefined);
    }
  }, []);
  const current =
    m && m.timed !== false && (m.stored || m.link)
      ? m.segments.findLastIndex((s) => s.start <= time + 0.05)
      : -1;
  return {
    audio,
    start,
    time,
    setTime,
    following,
    setFollowing,
    jump,
    setJump,
    embed,
    stage,
    setStage,
    setFlat,
    videoHidden,
    setVideoHidden,
    picture,
    compactTools,
    wide,
    seek,
    current,
  };
}
