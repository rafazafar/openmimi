import { Icon } from "@iconify/react/offline";
import camera from "@iconify-icons/solar/videocamera-linear";
import cameraOff from "@iconify-icons/solar/videocamera-off-linear";
import { type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { T } from "./prefs";
import { Menu } from "./ui";

export type VideoView = { hidden: boolean; toggle: () => void };

export function VideoToggle({ hidden, toggle, overlay }: VideoView & { overlay?: boolean }) {
  const label = hidden ? T("Show video", "動画を表示") : T("Hide video", "動画を隠す");
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // Keep keyboard focus when the controls and the resize handle disappear.
    if (hidden && !overlay) button.current?.focus({ preventScroll: true });
  }, [hidden, overlay]);
  return (
    <button
      type="button"
      ref={button}
      className={overlay ? "video-hide" : "video-toggle"}
      title={label}
      aria-label={label}
      aria-expanded={!hidden}
      aria-controls="recording-video"
      onClick={toggle}
    >
      <Icon className="icon" icon={hidden ? camera : cameraOff} width={20} />
    </button>
  );
}

// Keep a custom size relative to the available space, including after rotation or a split view change.
type Size = "standard" | "compact" | "large" | number;
type Drag = { id: number; y: number; height: number; moved: boolean };

function videoSizes(width: number, room: number, viewport: number, ratio: number) {
  const natural = Math.round(width * ratio);
  // Leave the tools, handle and at least one transcript line in view.
  const text = viewport < 470 ? 68 : Math.min(136, Math.round(viewport * 0.2));
  const large = Math.max(40, Math.min(natural, room - 48 - 19 - text));
  const target = Math.round(viewport * 0.41);
  const standard = (width < 600 && natural <= large) || large < target + 16 ? large : target;
  const compact = Math.round(Math.max(Math.min(88, standard * 0.62), standard * 0.5));
  const min = Math.min(compact, Math.round(Math.max(48, Math.min(width * 0.2, viewport * 0.15, 104))));
  return { min, compact, standard, large, natural };
}

export function RecordingVideo({
  mount,
  hidden,
  hide,
  portrait,
}: {
  mount: (node: HTMLDivElement | null) => void;
  hidden: boolean;
  hide: () => void;
  portrait: boolean;
}) {
  const container = useRef<HTMLDivElement>(null),
    drag = useRef<Drag | null>(null),
    suppressClick = useRef(false);
  const [sizes, setSizes] = useState(() => videoSizes(0, 0, innerHeight, 9 / 16)),
    [size, setSize] = useState<Size>("standard"),
    [preview, setPreview] = useState<number | null>(null);
  useLayoutEffect(() => {
    const stage = container.current!;
    const pane = stage.parentElement!;
    const measure = () => {
      const video = stage.querySelector("video");
      const ratio =
        video?.videoWidth && video.videoHeight
          ? video.videoHeight / video.videoWidth
          : portrait
            ? 16 / 9
            : 9 / 16;
      setSizes(videoSizes(pane.clientWidth, pane.clientHeight, innerHeight, ratio));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    // The player mounts the media in this pane with a portal. Its metadata can arrive later.
    stage.addEventListener("loadedmetadata", measure, true);
    stage.addEventListener("resize", measure, true);
    measure();
    return () => {
      observer.disconnect();
      stage.removeEventListener("loadedmetadata", measure, true);
      stage.removeEventListener("resize", measure, true);
    };
  }, [portrait]);

  const clamp = (px: number) => Math.max(sizes.min, Math.min(sizes.large, Math.round(px)));
  const height = clamp(preview ?? (typeof size === "number" ? size * sizes.large : sizes[size]));
  const cancel = () => {
    drag.current = null;
    setPreview(null);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const delta = e.clientY - d.y;
    if (!d.moved && Math.abs(delta) < 4) return;
    d.moved = true;
    suppressClick.current = true;
    setPreview(clamp(d.height + delta));
  };
  const release = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    cancel();
    if (!d.moved) return;
    const aim = d.height + e.clientY - d.y;
    if (aim < sizes.min - 28) return hide();
    const px = clamp(aim);
    const snap = (["compact", "standard", "large"] as const).find((key) => Math.abs(px - sizes[key]) <= 10);
    setSize(snap ?? px / sizes.large);
  };

  const full = T("Full width", "幅に合わせる");
  const large = sizes.large === sizes.natural ? full : T("Large", "大");
  const label = T("Video height", "動画の高さ");
  return (
    <div
      className={preview === null ? "stage recording-stage" : "stage recording-stage dragging"}
      ref={container}
      style={{ height: hidden ? 0 : height }}
      inert={hidden}
    >
      <div id="recording-video" ref={mount} />
      <Menu
        align="center"
        panelClass="video-sizes"
        label={label}
        items={[
          sizes.large > sizes.standard && {
            label: large,
            on: height === sizes.large,
            run: () => setSize("large"),
          },
          {
            label: sizes.standard === sizes.large ? large : T("Default", "標準"),
            on: height === sizes.standard,
            run: () => setSize("standard"),
          },
          { label: T("Compact", "コンパクト"), on: height === sizes.compact, run: () => setSize("compact") },
          null,
          { label: T("Hide video", "動画を隠す"), run: hide },
        ]}
      >
        <div
          className="video-grip"
          tabIndex={0}
          role="separator"
          aria-label={label}
          aria-controls="recording-video"
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round((height * 100) / sizes.large)}
          aria-description={T(
            "Drag or use the up and down arrow keys. Press Enter for sizes, Home to hide or End to enlarge.",
            "ドラッグまたは上下の矢印キーで調整します。Enter でサイズを選択、Home で非表示、End で最大にします。",
          )}
          title={T("Drag to resize or tap for sizes", "ドラッグで高さを調整、タップでサイズを選択")}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary || drag.current) return;
            suppressClick.current = false;
            drag.current = {
              id: e.pointerId,
              height: container.current!.clientHeight,
              y: e.clientY,
              moved: false,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={move}
          onPointerUp={release}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onClickCapture={(e) => {
            // A drag also dispatches a click on release. Only a tap opens the size menu.
            if (suppressClick.current && e.detail) e.stopPropagation();
          }}
          onKeyDown={(e) => {
            const delta = e.shiftKey ? 32 : 12;
            switch (e.key) {
              case "ArrowUp":
                setSize(clamp(height - delta) / sizes.large);
                break;
              case "ArrowDown":
                setSize(clamp(height + delta) / sizes.large);
                break;
              case "Home":
                hide();
                break;
              case "End":
                setSize("large");
                break;
              case "Enter":
              case " ":
                e.currentTarget.click();
                break;
              case "Escape":
                if (!drag.current) return;
                cancel();
                break;
              default:
                return;
            }
            e.preventDefault();
          }}
        />
      </Menu>
    </div>
  );
}
