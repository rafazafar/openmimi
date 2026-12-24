import { type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { T } from "./prefs";

const KEY = "openmimi-split",
  LEFT_MIN = 420,
  RIGHT_MIN = 320;
/** The right panel's share of the width, in percent. null: the stylesheet decides. */
const stored = () => {
  try {
    const n = Number(localStorage.getItem(KEY));
    return n > 0 && n < 100 ? n : null;
  } catch {
    return null;
  }
};

/** The gap between the transcript and the panel next to it. Drag it to resize both, or double-click to reset. */
export function Divider() {
  const el = useRef<HTMLDivElement>(null),
    grab = useRef(0),
    [share, setShare] = useState(stored),
    [dragging, setDragging] = useState(false);
  useLayoutEffect(() => {
    const desk = el.current!.parentElement!;
    if (share === null) {
      desk.style.removeProperty("--left");
      desk.style.removeProperty("--right");
    } else {
      desk.style.setProperty("--left", `${100 - share}fr`);
      desk.style.setProperty("--right", `${share}fr`);
    }
  }, [share]);

  const measure = () => {
    const desk = el.current!.parentElement!,
      gap = parseFloat(getComputedStyle(desk).columnGap),
      left = desk.querySelector(".script")!.getBoundingClientRect();
    return {
      start: left.left,
      width: left.width,
      total: desk.querySelector(".rail")!.getBoundingClientRect().left - gap * 2 - left.left,
    };
  };
  /** Gives the transcript this many pixels, as far as both panels stay usable. */
  const resize = (width: number) => {
    const { total } = measure(),
      left = Math.max(LEFT_MIN, Math.min(total - RIGHT_MIN, width));
    keep(Math.round((1 - left / total) * 1000) / 10);
  };
  const keep = (n: number | null) => {
    setShare(n);
    try {
      if (n === null) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, String(n));
    } catch {
      /* lasts until reload */
    }
  };
  const drop = () => setDragging(false);
  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const { start, width } = measure();
    grab.current = e.clientX - start - width;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  return (
    <div
      ref={el}
      className={`divider ${dragging ? "on" : ""}`}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={T("Resize panels", "パネルの幅を変更")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(100 - (share ?? 40))}
      title={T("Drag to resize. Double-click to reset.", "ドラッグで幅を変更、ダブルクリックで元に戻す")}
      onPointerDown={press}
      onPointerMove={(e) => {
        if (dragging) resize(e.clientX - measure().start - grab.current);
      }}
      onPointerUp={drop}
      onPointerCancel={drop}
      onLostPointerCapture={drop}
      onDoubleClick={() => keep(null)}
      onKeyDown={(e) => {
        const { width, total } = measure(),
          to = { ArrowLeft: width - 24, ArrowRight: width + 24, Home: 0, End: total }[e.key];
        if (to !== undefined) {
          e.preventDefault();
          resize(to);
        }
      }}
    />
  );
}
