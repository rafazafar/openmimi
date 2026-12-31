import { type ReactNode, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { gsap } from "gsap";
import { useApp } from "./store";

/** A menu above its trigger's form, including when the form is in a modal dialog. */
export function QuickPanel({
  anchor,
  label,
  className,
  close,
  children,
}: {
  anchor: HTMLButtonElement;
  label: string;
  className: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { signedIn } = useApp().session;
  useLayoutEffect(() => {
    if (!signedIn) return;
    const panel = ref.current!;
    const viewport = window.visualViewport;
    const position = () => {
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? innerHeight);
      const a = anchor.getBoundingClientRect();
      const up = a.top - top - 20;
      const down = bottom - a.bottom - 20;
      const above = down < 402 && up > down;
      // WebKit can fire resize before it updates a stored media query.
      // A keyboard or rotation may also move the trigger outside the visible area.
      const sheet = innerWidth <= 820 || a.top < top || a.bottom > bottom || Math.max(up, down) < 260;
      panel.classList.toggle("sheet", sheet);
      panel.classList.toggle("above", !sheet && above);
      const height = sheet ? bottom - top - 12 : above ? up : down;
      panel.classList.toggle("short", height < 315);
      Object.assign(panel.style, {
        maxHeight: Math.max(0, height) + "px",
        left: sheet
          ? ""
          : Math.max(12, Math.min(a.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 12)) + "px",
        top: !sheet && !above ? a.bottom + 8 + "px" : "auto",
        bottom: sheet ? innerHeight - bottom + "px" : above ? innerHeight - a.top + 8 + "px" : "auto",
      });
      return sheet ? 24 : above ? 6 : -6;
    };
    // Make the sheet's close button focusable before showModal picks the first control.
    // Otherwise mobile browsers open the keyboard when the user only wants to browse.
    position();
    panel.showModal();
    const y = position();
    const motion = gsap.matchMedia();
    motion.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.from(panel, {
        y,
        opacity: 0,
        duration: 0.18,
        ease: "power3.out",
        clearProps: "transform,opacity",
      });
    });
    addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      motion.revert();
      panel.close();
      if (anchor.isConnected) anchor.focus({ preventScroll: true });
    };
  }, [anchor, signedIn]);
  // Portals sit outside the app container that the sign-in screen hides.
  if (!signedIn) return null;
  return createPortal(
    <dialog
      ref={ref}
      aria-label={label}
      className={"quick-panel " + className}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </dialog>,
    document.body,
  );
}
