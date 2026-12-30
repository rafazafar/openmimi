import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@iconify/react/offline";
import arrow from "@iconify-icons/solar/alt-arrow-down-linear";
import bluetooth from "@iconify-icons/solar/bluetooth-linear";
import bot from "@iconify-icons/solar/bot-linear";
import close from "@iconify-icons/solar/close-linear";
import link from "@iconify-icons/solar/link-linear";
import microphone from "@iconify-icons/solar/microphone-2-linear";
import tab from "@iconify-icons/solar/monitor-linear";
import screen from "@iconify-icons/solar/video-frame-play-horizontal-linear";
import upload from "@iconify-icons/solar/upload-linear";
import wave from "@iconify-icons/solar/soundwave-linear";
import { gsap } from "gsap";
import { useWays } from "./New";
import { T } from "./prefs";
import { useRecorderShortcut } from "./recorders";
import { useApp } from "./store";
import { Link } from "./ui";

type Ways = ReturnType<typeof useWays>;
const icons = { bot, tab, screen, mic: microphone, upload, url: link };
const bars = [3, 8, 12, 7, 5, 14, 25, 17, 9, 5, 13, 23, 32, 22, 15, 8, 4, 10];

function navigate(e: KeyboardEvent<HTMLDialogElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const choices = [...e.currentTarget.querySelectorAll<HTMLElement>(".record-choice:not(:disabled)")];
  const i = choices.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? choices.length - 1
        : (i + (e.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length;
  e.preventDefault();
  choices[next]?.focus();
}

function Chooser({ ways, anchor, dismiss }: { ways: Ways; anchor: HTMLButtonElement; dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      dialog.style.setProperty("--below", rect.bottom + 8 + "px");
      dialog.style.setProperty("--right", Math.max(16, innerWidth - rect.right) + "px");
    };
    position();
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>(".record-choice:enabled")?.focus({ preventScroll: true });
    const motion = gsap.matchMedia();
    motion.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.from(dialog, {
        opacity: 0,
        y: innerWidth <= 820 ? 32 : -6,
        duration: 0.2,
        ease: "power3.out",
        clearProps: "transform,opacity",
      });
    });
    addEventListener("resize", position);
    return () => {
      removeEventListener("resize", position);
      motion.revert();
      dialog.close();
    };
  }, [anchor]);
  const labels = {
    bot: T("Send a meeting bot", "会議にボットを送る"),
    tab: T("Record tab audio", "タブの音声を録音"),
    screen: T("Record the screen", "画面を録画"),
    mic: T("Record with microphone", "マイクで録音"),
    upload: T("Upload a file", "ファイルをアップロード"),
    url: T("Transcribe from a URL", "URLから文字起こし"),
  };
  const choice = (id: Ways[number]["id"]) => {
    const way = ways.find((w) => w.id === id);
    if (!way) return null;
    const note = way.why ?? way.hint;
    return (
      <button
        type="button"
        className="record-choice"
        disabled={!way.run}
        onClick={() => {
          dismiss();
          void way.run?.();
        }}
      >
        <span>
          <Icon icon={icons[id]} width={20} />
        </span>
        <span>
          {labels[id]}
          {note && <small>{note}</small>}
        </span>
      </button>
    );
  };
  return (
    <dialog
      className="record-chooser"
      ref={ref}
      aria-labelledby="record-heading"
      onKeyDown={navigate}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div>
        <header>
          <h2 id="record-heading">{T("Record", "録音")}</h2>
          <button type="button" aria-label={T("Close", "閉じる")} onClick={dismiss}>
            <Icon icon={close} width={22} />
          </button>
        </header>
        {choice("bot")}
        {choice("tab")}
        {choice("screen")}
        {choice("mic")}
        <h2>{T("Import", "取り込み")}</h2>
        {choice("upload")}
        {choice("url")}
        <Link className="record-choice" to="/recorders" onClick={dismiss}>
          <span>
            <Icon icon={wave} width={20} />
          </span>
          <span>{T("Import from a recorder", "レコーダーから取り込む")}</span>
        </Link>
      </div>
    </dialog>
  );
}

export function RecordingControls({ folder }: { folder: string | null }) {
  const { session, dialog } = useApp(),
    ways = useWays(folder),
    file = ways.find((w) => w.id === "upload")!,
    recorder = useRecorderShortcut(session),
    [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (dialog) setAnchor(null);
  }, [dialog]);
  return (
    <div className="record-controls">
      <button
        className="start-record"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        {T("Record", "録音")}
        <Icon icon={arrow} width={15} />
        <span className="record-wave" aria-hidden="true">
          {bars.map((h, i) => (
            <i key={i} style={{ height: h }} />
          ))}
        </span>
      </button>
      <button
        className="record-shortcut"
        type="button"
        onClick={file.run}
        disabled={!file.run}
        title={file.why}
      >
        <Icon icon={upload} />
        {T("Upload", "アップロード")}
      </button>
      <Link className="record-shortcut" to={recorder?.to ?? "/recorders"}>
        <Icon icon={recorder ? bluetooth : wave} />
        {recorder?.label ?? T("Recorders", "レコーダー")}
      </Link>
      {anchor && !dialog && <Chooser anchor={anchor} ways={ways} dismiss={() => setAnchor(null)} />}
    </div>
  );
}
