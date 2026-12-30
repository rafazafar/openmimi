import { type PointerEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { Icon } from "@iconify/react/offline";
import closeIcon from "@iconify-icons/solar/close-linear";
import { gsap } from "gsap";
import { T } from "./prefs";

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The modal keeps keyboard focus and touch input off the page behind the navigation. */
export function Drawer({ brand, children, close }: { brand: ReactNode; children: ReactNode; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null),
    sheet = useRef<HTMLDivElement>(null),
    shade = useRef<HTMLDivElement>(null),
    start = useRef<{ x: number; y: number; time: number; dragging: boolean } | null>(null);
  useLayoutEffect(() => {
    const root = dialog.current!,
      panel = sheet.current!,
      background = shade.current!;
    root.showModal();
    const motion = gsap.matchMedia();
    motion.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.from(panel, { xPercent: -100, duration: 0.27, ease: "power3.out" });
      gsap.from(background, { opacity: 0, duration: 0.2 });
    });
    // Only a mouse wheel inside this panel uses smooth scrolling. Touch stays native.
    const scroller = panel.querySelector<HTMLElement>(".nav-scroll");
    const content = scroller?.firstElementChild;
    if (scroller && content) {
      motion.add("(any-pointer: fine) and (prefers-reduced-motion: no-preference)", () => {
        let stopped = false,
          destroy: (() => void) | undefined;
        void import("lenis")
          .then(({ default: Lenis }) => {
            if (stopped) return;
            const wheel = new Lenis({ wrapper: scroller, content, autoRaf: true, lerp: 0.19 });
            destroy = () => wheel.destroy();
          })
          .catch(() => {
            /* Native scrolling still works offline. */
          });
        return () => {
          stopped = true;
          destroy?.();
        };
      });
    }
    return () => {
      motion.revert();
      gsap.killTweensOf([panel, background]);
      root.close();
    };
  }, []);

  function settle(dismiss: boolean) {
    start.current = null;
    if (reduced()) {
      if (dismiss) close();
      return;
    }
    gsap.to(shade.current, { opacity: dismiss ? 0 : 1, duration: 0.16, overwrite: true });
    gsap.to(sheet.current, {
      xPercent: dismiss ? -100 : 0,
      duration: 0.18,
      ease: "power2.out",
      overwrite: true,
      onComplete: dismiss ? close : undefined,
    });
  }
  function drag(event: PointerEvent<HTMLDivElement>) {
    const origin = start.current;
    if (!origin || !event.isPrimary) return;
    const dx = origin.x - event.clientX;
    if (!origin.dragging) {
      const dy = Math.abs(event.clientY - origin.y);
      if (Math.max(Math.abs(dx), dy) < 9) return;
      if (dx < dy) {
        start.current = null;
        return;
      }
      origin.dragging = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (reduced()) return;
    const fraction = Math.max(0, Math.min(1, dx / event.currentTarget.offsetWidth));
    gsap.set(sheet.current, { xPercent: -100 * fraction, overwrite: true });
    gsap.set(shade.current, { opacity: 1 - fraction, overwrite: true });
  }
  return (
    <dialog
      ref={dialog}
      className="nav-drawer"
      aria-label={T("Navigation", "ナビゲーション")}
      onCancel={(event) => {
        event.preventDefault();
        settle(true);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) settle(true);
        else if (
          (event.target as Element).closest("a[href]") &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey
        )
          close();
      }}
    >
      <div ref={shade} className="drawer-shade" aria-hidden="true" />
      <div
        ref={sheet}
        className="drawer-sheet"
        onPointerDown={(e) => {
          if (e.pointerType === "touch" && e.isPrimary)
            start.current = { x: e.clientX, y: e.clientY, time: e.timeStamp, dragging: false };
        }}
        onPointerMove={drag}
        onPointerUp={(e) => {
          const origin = start.current;
          if (!origin || !e.isPrimary) return;
          start.current = null;
          if (!origin.dragging) return;
          const dx = origin.x - e.clientX;
          settle(dx > e.currentTarget.offsetWidth * 0.28 || (dx > 40 && e.timeStamp - origin.time < 220));
        }}
        onPointerCancel={() => {
          if (start.current?.dragging) settle(false);
          start.current = null;
        }}
      >
        <div className="drawer-head">
          {brand}
          <button
            type="button"
            className="icon-button"
            aria-label={T("Close menu", "メニューを閉じる")}
            onClick={() => settle(true)}
          >
            <Icon icon={closeIcon} width={21} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
