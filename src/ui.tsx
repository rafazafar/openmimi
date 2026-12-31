import {
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  cloneElement,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import type { Color } from "../shared/notes";
import { T } from "./prefs";

/* ---------- places ---------- */
export function go(path: string, replace = false) {
  history[replace ? "replaceState" : "pushState"](null, "", path);
  dispatchEvent(new Event("moved"));
}
export const usePath = () =>
  useSyncExternalStore(
    (f) => {
      addEventListener("popstate", f);
      addEventListener("moved", f);
      return () => {
        removeEventListener("popstate", f);
        removeEventListener("moved", f);
      };
    },
    () => location.pathname,
  );
/** Keep the drawer and the tabbed meeting view on the same breakpoint. */
export const useWide = () => useMedia("(min-width: 821px)");
export function useMedia(rule: string) {
  const query = useMemo(() => matchMedia(rule), [rule]);
  const subscribe = useCallback(
    (update: () => void) => {
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => query.matches);
}
export const Link = ({ to, onClick, ...p }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
  <a
    href={to}
    {...p}
    onClick={(e) => {
      onClick?.(e);
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      go(to);
    }}
  />
);

/* ---------- icons ---------- */
const ICONS = {
  inbox: "M4 13.500 7 5h10l3 8.500V19H4zM4 13.500h4.500L10 16h4l1.500-2.500H20",
  project: "M4 8h16v11.500H4zM9 8V5h6v3M4 13h16",
  home: "M4 11l8-7 8 7v9h-5.500v-5.500h-5V20H4z",
  folder:
    "M3.500 6.500A1.500 1.500 0 0 1 5 5h4.500l2 2.500H19A1.500 1.500 0 0 1 20.500 9v8.500A1.500 1.500 0 0 1 19 19H5a1.500 1.500 0 0 1-1.500-1.500zM3.500 11h17",
  folderPlus:
    "M3.500 6.500A1.500 1.500 0 0 1 5 5h4.500l2 2.500H19A1.500 1.500 0 0 1 20.500 9v8.500A1.500 1.500 0 0 1 19 19H5a1.500 1.500 0 0 1-1.500-1.500zM12 10.500v5M9.500 13h5",
  folderMove:
    "M3.500 6.500A1.500 1.500 0 0 1 5 5h4.500l2 2.500H19A1.500 1.500 0 0 1 20.500 9v8.500A1.500 1.500 0 0 1 19 19H5a1.500 1.500 0 0 1-1.500-1.500zM9 13.200h6M12.800 11l2.200 2.200-2.200 2.200",
  calendar: "M4 6.500h16V20H4zM4 11h16M8.500 4v4M15.500 4v4M8 15h3",
  star: "M12 4l2.500 5.200 5.600.8-4 4 .9 5.600-5-2.700-5 2.700.9-5.600-4-4 5.600-.8z",
  search: "M11 4.500a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13zM15.800 15.800 20 20",
  trash: "M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.7 13h9.600l.7-13M10 10.500v6M14 10.500v6",
  micOff:
    "M9 5a3 3 0 0 1 6 0v6M9 9v2a3 3 0 0 0 4.65 2.5M5 10v1a7 7 0 0 0 11.9 5M18.7 13a8 8 0 0 0 .3-2v-1M12 18v4m-4 0h8M2.5 2.5l19 19",
  mic: "M12 3.500a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3zM5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3M8.500 21h7",
  fileUp: "M6 3.500h8.500L19 8v12.500H6zM12.500 17v-6M10 13l2.500-2.500L15 13",
  bot: "M4 9.500a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3zM12 6.500V4M9 12h.01M15 12h.01M2 11v2M22 11v2",
  play2: "M4 5.500h16v13H4zM10.500 9.500v5l4-2.500z",
  screen: "M3.500 6.500h12v11h-12zM15.500 10.500l5-3v9l-5-3z",
  wave: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4",
  apps: "M4.500 4.500h6v6h-6zM4.500 13.500h6v6h-6zM13.500 13.500h6v6h-6zM16.500 4v7M13 7.500h7",
  fold: "M11.500 6 5.500 12l6 6M18.500 6l-6 6 6 6",
  unfold: "M12.500 6l6 6-6 6M5.500 6l6 6-6 6",
  heading: "M6.500 5v14M17.500 5v14M6.500 12h11",
  text: "M5 7V5.500h14V7M12 5.500v13M9.500 18.500h5",
  todo: "M4.500 4.500h15v15h-15zM8.500 12l2.500 2.500 4.500-5",
  cloudCheck:
    "M7 18.500a4.200 4.200 0 0 1-.6-8.300 6 6 0 0 1 11.500 0A4.200 4.200 0 0 1 17 18.500zM9.500 13.500l2 2 3.500-4",
  zoomIn:
    "M11 4.500a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13zM15.800 15.800 20 20M11 8.500v5M8.500 11h5",
  zoomOut: "M11 4.500a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13zM15.800 15.800 20 20M8.500 11h5",
  fit: "M4.500 9V4.500H9M15 4.500h4.500V9M19.500 15v4.500H15M9 19.500H4.500V15M9 9h6v6H9z",
  full: "M14 4.500h5.500V10M10 19.500H4.500V14M19.500 4.500 13.500 10.500M4.500 19.500l6-6",
  target:
    "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM12 12h.01",
  screen2: "M4 5h16v11H4zM9 20h6M12 16v4M9.500 8.500 7.500 10.500l2 2M14.500 8.500l2 2-2 2",
  book: "M12 6.500C10 5 7.500 4.500 4 4.500v13c3.500 0 6 .5 8 2 2-1.500 4.500-2 8-2v-13c-3.500 0-6 .5-8 2zM12 6.500v13",
  lock: "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3M12 14.500v2",
  link: "M10 14a4 4 0 0 0 6 .3l2.500-2.500a4 4 0 0 0-5.700-5.700L11.500 7.500M14 10a4 4 0 0 0-6-.3l-2.500 2.500a4 4 0 0 0 5.700 5.700l1.300-1.400",
  restore: "M5 12a7 7 0 1 0 2.200-5.100L4.500 9.500M4.500 4.500v5h5M12 8.500V12l2.500 1.500",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20c.5-4 3.300-6 7.500-6s7 2 7.500 6z",
  qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2.500v2.500H14zM20 14v2.500M17.500 20H20v-1M14 20h1M7 7h.01M17 7h.01M7 17h.01",
  merge: "M12 4v6M9 7.500 12 10.500l3-3M5 13.500h14M5 18h14",
  plus: "M12 5v14M5 12h14",
  more: "M12 5.500h.01M12 12h.01M12 18.500h.01",
  check: "M5 12.500l4.500 4.500L19 7.500",
  x: "M6 6l12 12M18 6 6 18",
  right: "M9 5.500l6.500 6.500L9 18.500",
  down: "M5.500 9l6.500 6.500L18.500 9",
  up: "M5.500 15 12 8.500l6.500 6.500",
  left: "M15 5.500 8.500 12l6.500 6.500",
  arrow: "M12 4.500v15M6 13.500l6 6 6-6",
  arrowUp: "M12 19.500v-15M6 10.500l6-6 6 6",
  play: "M7.500 5v14l11.500-7z",
  pause: "M7 5h3.500v14H7zM13.500 5H17v14h-3.500z",
  stop: "M6.500 6.500h11v11h-11z",
  back3: "M5 12.500A7.200 7.200 0 1 0 8 6.600M8.500 3.500 7.500 7l3.500 1",
  fwd3: "M19 12.500A7.200 7.200 0 1 1 16 6.600M15.500 3.500l1 3.500-3.500 1",
  share:
    "M17 3.800a2.300 2.300 0 1 1 0 4.600 2.300 2.300 0 0 1 0-4.600zM6.500 9.700a2.300 2.300 0 1 1 0 4.600 2.300 2.300 0 0 1 0-4.600zM17 15.600a2.300 2.300 0 1 1 0 4.600 2.300 2.300 0 0 1 0-4.600zM8.600 11l6.400-3.700M8.600 13l6.400 3.700",
  replace: "M17.500 17.500A7.500 7.500 0 1 1 19.500 12M20 20l-2.500-2.500M19.500 8v4h-4",
  clip: "M19 11.500l-7.300 7.300a4.500 4.500 0 0 1-6.400-6.400L13 4.800a3 3 0 0 1 4.200 4.200l-7.400 7.400a1.500 1.500 0 0 1-2.100-2.100L14.500 7.500",
  download: "M12 4v11M7.500 11 12 15.500 16.500 11M4 14.500V20h16v-5.500",
  send: "M19 11V4.500H5v15h6M8.500 8.500h7M8.500 12h4M14 17h6.500M18 14.500l2.500 2.500-2.500 2.500",
  save: "M5 4h14v16H5zM8.500 4v5h7V4M8.500 14.500h7",
  translate:
    "M4 6.500h9M8.500 4v2.500M11 6.500c-.8 4-3.200 6.500-6.500 8M6 9.500c1.200 2.300 3 3.900 5.500 5M12.500 20l4-9.500 4 9.500M14 17h5",
  edit: "M4.500 19.500l1-4.500L16 4.500l3.500 3.500L9 18.500zM13.500 7l3.500 3.500M13 19.500h7",
  panel: "M4 5h16v14H4zM14 5v14",
  copy: "M8.500 8.500H20V18H8.500zM15.500 8.500V5H4v9.500h4.500M11.500 12h5.500M11.500 15h3.500",
  redo: "M5 12a7 7 0 1 0 2.200-5.100L4.500 9.500M4.500 4.500v5h5",
  comment: "M4 5h16v11.500h-8.500L8 19.500v-3H4zM8.500 9h7M8.500 12.500h4.500",
  mark: "M7 4h10v16l-5-4-5 4z",
  pie: "M12 4a8 8 0 1 0 8 8h-8zM15 4.600A8 8 0 0 1 19.400 9",
  spark:
    "M10 4c.7 4.500 2.800 6.600 7.300 7.300C12.800 12 10.700 14.100 10 18.600 9.300 14.100 7.200 12 2.700 11.300 7.200 10.600 9.300 8.500 10 4zM18.500 15v5M16 17.500h5",
  help: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM9.700 9.800a2.300 2.300 0 1 1 3.400 2c-.8.4-1.100.9-1.100 1.700M12 16.200v.01",
  info: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8v.01",
  alert: "M12 4 21 19.500H3zM12 10v4.500M12 17.200v.01",
  globe:
    "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM4 12h16M12 4c2.700 2.600 3.500 5 3.500 8s-.8 5.400-3.500 8c-2.700-2.600-3.500-5-3.500-8s.8-5.400 3.500-8z",
  menu: "M4.500 7h15M4.500 12h15M4.500 17h15",
  gear: "M12 3.500l2 2.300 3-.4.600 3 2.700 1.500L19 12.500l1.300 2.700-2.700 1.400-.6 3-3-.4-2 2.300-2-2.300-3 .4-.6-3-2.700-1.400L5 12.500 3.700 9.900l2.700-1.500.6-3 3 .4zM12 9.500a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  sliders: "M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1M15 5v4M9 10v4M17 15v4",
  bell: "M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 20.500h4",
  people:
    "M9 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM3 19.500c.4-3.600 2.600-5.300 6-5.300s5.600 1.700 6 5.300zM15.500 4.800a3.500 3.500 0 0 1 0 6.400M17.500 14.500c2.100.7 3.300 2.400 3.500 5",
  bolt: "M5 4.500h5v5H5zM14 14.500h5v5h-5zM10 7h4.500a2.500 2.500 0 0 1 0 5h-5a2.500 2.500 0 0 0 0 5H14",
  template: "M4 4h10v10H4zM14 9.500h6v10.500H9.500v-6",
  list: "M4 6.500h.01M8.500 6.500H20M4 12h.01M8.500 12H20M4 17.500h.01M8.500 17.500H20",
  shield:
    "M12 3.500l7.500 2.800v5.200c0 4.500-3 7.500-7.500 9-4.500-1.500-7.500-4.500-7.500-9V6.300zM9 12l2.200 2.200L15.500 10",
  out: "M14 8V4.500H4.500v15H14V16M9.500 12h11M17 8.500l3.500 3.500-3.500 3.500",
  cloud: "M8 17.500H6.500a4 4 0 0 1-.5-8 6 6 0 0 1 11.700 0 4 4 0 0 1-.7 8H16M12 20.500V12M9 14.500l3-3 3 3",
  clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 7.500V12l3 2",
} as const;
export type IconName = keyof typeof ICONS;
const SOLID = new Set<IconName>(["play", "pause", "stop"]);
export const Icon = ({
  n,
  size = 16,
  solid = SOLID.has(n),
}: {
  n: IconName;
  size?: number;
  solid?: boolean;
}) => (
  <svg
    className="icon"
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill={solid ? "currentColor" : "none"}
    stroke="currentColor"
    strokeWidth={n === "more" ? 3 : 1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={ICONS[n]} />
  </svg>
);
export const FolderIcon = () => (
  <svg
    className="folder-icon"
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M2.500 6.500a2 2 0 0 1 2-2h4.800l2.200 2.500h8a2 2 0 0 1 2 2v8.500a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2z" />
  </svg>
);
/** The coloured mark in front of a project or folder. */
export const PlaceIcon = ({ project }: { project: boolean }) =>
  project ? (
    <svg
      className="folder-icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M8 7V5.500A1.500 1.500 0 0 1 9.500 4h5A1.500 1.500 0 0 1 16 5.500V7h3.500a2 2 0 0 1 2 2v3h-19V9a2 2 0 0 1 2-2zM10 7h4V6h-4zM2.500 13.500h7.500V15h4v-1.500h7.500V18a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2z" />
    </svg>
  ) : (
    <FolderIcon />
  );
/** Tells video, uploaded audio and browser recordings apart. */
export const FileIcon = ({ type }: { type: string }) => {
  const k =
    type === "text/plain"
      ? "text"
      : type.startsWith("video/")
        ? "video"
        : type.startsWith("audio/webm")
          ? "live"
          : "audio";
  return (
    <span className={`file-icon ${k}`}>
      <Icon n={k === "text" ? "text" : k === "video" ? "screen" : k === "live" ? "mic" : "wave"} size={12} />
    </span>
  );
};

/** A speaker, in the colour of the tone-n around it. */
export const Face = () => (
  <span className="face" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
      <circle cx="12" cy="9.500" r="3.700" />
      <path d="M4.800 20.500c.6-4.200 3.400-6 7.200-6s6.600 1.800 7.200 6z" />
    </svg>
  </span>
);

/* ---------- controls ---------- */
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;
export const later = () => T("Not available yet", "まだ使えません");
export const IconButton = ({
  icon,
  label,
  size = 18,
  ...p
}: { icon: IconName; label: string; size?: number } & ButtonProps) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    {...p}
    className={`icon-button ${p.className ?? ""}`}
  >
    <Icon n={icon} size={size} />
  </button>
);
/** A feature Notta has and OpenMimi does not. It keeps its place, greyed out, and says why when pointed at. */
export const Off = ({
  className = "",
  children,
  label,
  why,
}: {
  className?: string;
  children: ReactNode;
  label?: string;
  why?: string;
}) => (
  <button
    type="button"
    className={`off ${className}`}
    aria-disabled="true"
    aria-label={label && `${label}. ${why ?? later()}`}
    title={label ? `${label}: ${why ?? later()}` : (why ?? later())}
    onClick={(e) => {
      e.preventDefault();
      e.stopPropagation();
    }}
  >
    {children}
  </button>
);
export const OffIcon = ({
  icon,
  label,
  className = "",
}: {
  icon: IconName;
  label: string;
  className?: string;
}) => (
  <Off className={`icon-button ${className}`} label={label}>
    <Icon n={icon} size={18} />
  </Off>
);

export const PrivateTag = () => (
  <span className="private" title={T("Private", "非公開")}>
    <Icon n="lock" size={13} />
  </span>
);

/** Marks a record that anyone with its link can open. */
export const SharedTag = () => (
  <span
    className="pill shared-tag"
    title={T("Anyone with the public link can view this.", "公開リンクを知っている人は誰でも閲覧できます。")}
  >
    {T("Shared", "共有中")}
  </span>
);
/** A star that is either on or off. */
export const Star = ({
  on,
  onChange,
  className = "",
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  className?: string;
}) => (
  <button
    type="button"
    className={`icon-button star ${on ? "on" : ""} ${className}`}
    aria-pressed={on}
    aria-label={T("Star", "スター")}
    title={on ? T("Remove star", "スターを外す") : T("Star", "スターを付ける")}
    onClick={(e) => {
      e.preventDefault();
      e.stopPropagation();
      onChange(!on);
    }}
  >
    <Icon n="star" size={18} solid={on} />
  </button>
);
export function Select<V extends string>({
  value,
  options,
  onChange,
  ...p
}: {
  value: V;
  options: readonly (readonly [V, string])[];
  onChange: (v: V) => void;
  id?: string;
  "aria-label"?: string;
  disabled?: boolean;
}) {
  return (
    <span className="select">
      <select {...p} value={value} onChange={(e) => onChange(e.target.value as V)}>
        {options.map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
      <Icon n="down" size={14} />
    </span>
  );
}
export const Checkbox = ({
  on,
  some,
  disabled,
  label,
  onChange,
}: {
  on: boolean;
  some?: boolean;
  disabled?: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) => (
  <input
    type="checkbox"
    disabled={disabled}
    aria-label={label}
    checked={on}
    ref={(e) => {
      if (e) e.indeterminate = Boolean(some);
    }}
    onChange={(e) => onChange(e.target.checked)}
    onClick={(e) => e.stopPropagation()}
  />
);

/** Closes something with Escape wherever the focus is, unless a dialog or menu in front of it should take the key. */
export function useEscape(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open], .menu")) close();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
}

/* ---------- menus ---------- */
export type MenuItem =
  | {
      label: string;
      icon?: IconName;
      /** Fills the icon with a colour. */ tint?: Color;
      run?: () => void;
      danger?: boolean;
      on?: boolean;
      hint?: string;
      /** Why it cannot be used right now, for features that do exist. */ why?: string;
    }
  | { head: string }
  | { node: ReactNode }
  | null
  | false;
/** An item without `run` is a feature that does not exist yet. The panel is drawn at the page root, or in the open dialog because nothing else shows above it, so no scroll area can clip it. */
export function Menu({
  items,
  footer,
  label,
  align = "end",
  panelClass,
  children,
}: {
  items: MenuItem[];
  /** Keep one action in view while the rest of a long menu scrolls. */
  footer?: Extract<MenuItem, { label: string }> | false;
  label: string;
  align?: "start" | "center" | "end";
  panelClass?: string;
  children: ReactElement<ButtonProps>;
}) {
  const [open, setOpen] = useState(false),
    anchor = useRef<HTMLSpanElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const close = (focus: boolean) => {
    setOpen(false);
    if (focus) anchor.current?.querySelector<HTMLElement>("button, [role=separator]")?.focus();
  };
  useLayoutEffect(() => {
    if (!open || !panel.current || !anchor.current) return;
    const a = anchor.current.getBoundingClientRect(),
      p = panel.current.getBoundingClientRect();
    const start =
        align === "center" ? (a.left + a.right - p.width) / 2 : align === "end" ? a.right - p.width : a.left,
      left = Math.max(8, Math.min(start, innerWidth - p.width - 8)),
      below = a.bottom + 4;
    Object.assign(panel.current.style, {
      left: `${left}px`,
      top: `${below + p.height > innerHeight - 8 ? Math.max(8, a.top - 4 - p.height) : below}px`,
    });
    panel.current.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [open, align]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) setOpen(false);
    };
    const moved = (e: Event) => {
      // Scrolling a separate pane (for example, the transcript) does not move the menu button.
      if (e.target instanceof Element && !e.target.contains(anchor.current)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    addEventListener("scroll", moved, true);
    addEventListener("resize", moved);
    return () => {
      document.removeEventListener("pointerdown", away);
      removeEventListener("scroll", moved, true);
      removeEventListener("resize", moved);
    };
  }, [open]);
  const renderItem = (x: MenuItem, i: number) =>
    x === false ? null : x === null ? (
      <hr key={i} />
    ) : "head" in x ? (
      <p key={i} className="menu-head">
        {x.head}
      </p>
    ) : "node" in x ? (
      <div key={i}>{x.node}</div>
    ) : (
      <button
        key={i}
        type="button"
        role={x.on === undefined ? "menuitem" : "menuitemradio"}
        aria-checked={x.on}
        aria-disabled={!x.run || undefined}
        title={x.run ? undefined : (x.why ?? later())}
        className={`${x.danger ? "danger" : ""} ${x.run ? "" : "off"}`}
        onClick={() => {
          if (!x.run) return;
          close(true);
          x.run();
        }}
      >
        {x.icon &&
          (x.tint ? (
            <span className={`flag c-${x.tint}`}>
              <Icon n={x.icon} solid />
            </span>
          ) : (
            <Icon n={x.icon} />
          ))}
        <span>
          {x.label}
          {x.hint && <small>{x.hint}</small>}
        </span>
        {x.on && <Icon n="check" />}
      </button>
    );
  return (
    <span className="menu-anchor" ref={anchor}>
      {cloneElement(children, {
        "aria-haspopup": "menu",
        "aria-expanded": children.props.role === "separator" ? undefined : open,
        onClick: (e: MouseEvent<HTMLButtonElement>) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(!open);
        },
      })}
      {open &&
        createPortal(
          <div
            className={panelClass ? `menu ${panelClass}` : "menu"}
            role="menu"
            aria-label={label}
            ref={panel}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              const all = [...panel.current!.querySelectorAll<HTMLElement>("button")],
                i = all.indexOf(document.activeElement as HTMLElement);
              if (e.key === "ArrowDown") {
                e.preventDefault();
                all[(i + 1) % all.length]?.focus();
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                all[(i - 1 + all.length) % all.length]?.focus();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close(true);
              }
              if (e.key === "Tab") setOpen(false);
            }}
          >
            {footer ? (
              <>
                <div className="menu-scroll">{items.map(renderItem)}</div>
                <hr />
                {renderItem(footer, items.length)}
              </>
            ) : (
              items.map(renderItem)
            )}
          </div>,
          anchor.current?.closest("dialog") ?? document.body,
        )}
    </span>
  );
}

/* ---------- dialogs ---------- */
type DialogFooter =
  | { actions?: ReactNode; submit?: never; onSubmit?: () => void }
  | {
      actions?: never;
      submit: { label: ReactNode; disabled?: boolean; destructive?: boolean };
      onSubmit: () => void;
    };

export function Dialog({
  title,
  head,
  wide,
  side,
  at,
  children,
  actions,
  submit,
  onClose,
  onSubmit,
  dismissible = true,
}: {
  title: string;
  dismissible?: boolean;
  /** Opens under this element, where there is room, instead of in the middle. */ at?: Element | null;
  /** Shown instead of the plain title. */ head?: ReactNode;
  wide?: boolean;
  /** A tall panel at the right edge, for longer forms. */ side?: boolean;
  children: ReactNode;
  onClose: () => void;
} & DialogFooter) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  // Closing before React takes the dialog away lets the browser return the focus to where it was.
  useLayoutEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    if (at && innerWidth > 820) {
      const b = at.getBoundingClientRect();
      d.classList.add("under");
      d.style.top = `${b.bottom + 8}px`;
      d.style.right = `${Math.max(16, innerWidth - b.right)}px`;
      d.style.maxHeight = `${innerHeight - b.bottom - 24}px`;
    }
    d.querySelector<HTMLElement>("input:not([type=radio], [type=file], [type=checkbox])")?.focus();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={side ? "side" : wide ? "wide" : ""}
      aria-labelledby={head ? undefined : id}
      aria-label={head ? title : undefined}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        /* a file picker was cancelled */ e.preventDefault();
        if (dismissible) onClose();
      }}
      onPointerDown={(e) => {
        if (dismissible && e.target === ref.current) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!submit?.disabled) onSubmit?.();
        }}
      >
        <header>
          {head ?? <h2 id={id}>{title}</h2>}
          <IconButton icon="x" label={T("Close", "閉じる")} disabled={!dismissible} onClick={onClose} />
        </header>
        {side ? <div className="side-body">{children}</div> : children}
        {submit ? (
          <footer>
            <button type="button" className="button" disabled={!dismissible} onClick={onClose}>
              {T("Cancel", "キャンセル")}
            </button>
            <button
              type="submit"
              className={`button ${submit.destructive ? "destructive" : "primary"}`}
              disabled={submit.disabled}
            >
              {submit.label}
            </button>
          </footer>
        ) : (
          actions && <footer>{actions}</footer>
        )}
      </form>
    </dialog>
  );
}
export const Tabs = <V extends string>({
  value,
  options,
  label,
  onChange,
}: {
  value: V;
  options: readonly (readonly [V, string, boolean?])[];
  label: string;
  onChange: (v: V) => void;
}) => (
  <div className="tabs" role="tablist" aria-label={label}>
    {options.map(([k, l, off]) =>
      off ? (
        <Off key={k} label={l}>
          {l}
        </Off>
      ) : (
        <button type="button" role="tab" key={k} aria-selected={k === value} onClick={() => onChange(k)}>
          {l}
        </button>
      ),
    )}
  </div>
);
export const Empty = ({
  art,
  title,
  children,
  action,
}: {
  art: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) => (
  <div className="empty">
    <span className="art">
      <Icon n={art} size={30} />
    </span>
    <h2>{title}</h2>
    {children && <p>{children}</p>}
    {action}
  </div>
);
