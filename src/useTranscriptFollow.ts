import { type RefObject, useEffect, useRef } from "react";
import type { Media } from "./embed";

/** Pause automatic scrolling for five seconds after a manual scroll. */
export function useTranscriptFollow(
  audio: RefObject<Media | null>,
  list: RefObject<HTMLOListElement | null>,
  current: number,
  enabled = true,
) {
  const lastScroll = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const touched = () => {
      lastScroll.current = Date.now();
    };
    addEventListener("wheel", touched, { passive: true });
    addEventListener("touchmove", touched, { passive: true });
    return () => {
      removeEventListener("wheel", touched);
      removeEventListener("touchmove", touched);
    };
  }, [enabled]);
  useEffect(() => {
    if (
      !enabled ||
      audio.current?.paused !== false ||
      Date.now() - lastScroll.current < 5000 ||
      list.current?.querySelector("textarea")
    )
      return;
    list.current?.children[current]?.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [current, audio, list, enabled]);
}
