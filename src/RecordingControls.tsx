import {
  startTransition,
  useActionState,
  useOptimistic,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Icon } from "@iconify/react/offline";
import arrow from "@iconify-icons/solar/alt-arrow-down-linear";
import bluetooth from "@iconify-icons/solar/bluetooth-linear";
import bot from "@iconify-icons/solar/bot-linear";
import close from "@iconify-icons/solar/close-linear";
import link from "@iconify-icons/solar/link-linear";
import microphone from "@iconify-icons/solar/microphone-2-linear";
import pin from "@iconify-icons/solar/pin-linear";
import pinned from "@iconify-icons/solar/pin-bold";
import tab from "@iconify-icons/solar/monitor-linear";
import screen from "@iconify-icons/solar/video-frame-play-horizontal-linear";
import upload from "@iconify-icons/solar/upload-linear";
import wave from "@iconify-icons/solar/soundwave-linear";
import { gsap } from "gsap";
import { useWays } from "./New";
import { type RecordingAction } from "../shared/accounts";
import { accountApi } from "./api/account";
import { message, setPref, T, usePrefs } from "./prefs";
import { useRecorderShortcut } from "./recorders";
import { useApp } from "./store";
import { Link } from "./ui";

const DEFAULT_PINS: RecordingAction[] = ["upload", "recorder", "tab"];
type Action = {
  id: RecordingAction;
  icon: typeof tab;
  shortcutIcon?: typeof tab;
  label: string;
  short: string;
  note?: string;
  run?: () => void;
  to?: string;
};

function useRecordingPins(report: (problem: string) => void) {
  const { session, refresh } = useApp();
  const local = usePrefs();
  const account = session.accounts ? session.me : null;
  const saved = account ? account.settings?.recordingPins : local.recordingPins;
  const [pins, preview] = useOptimistic(saved ?? DEFAULT_PINS);
  const latest = useRef<RecordingAction[]>([]);
  // Serialize saves so a slow request cannot undo a later click.
  const [, save] = useActionState(async (_: null, recordingPins: RecordingAction[]) => {
    try {
      await accountApi.changeMe({ recordingPins });
      await refresh();
    } catch (e) {
      // Each request contains the full toolbar. A newer request supersedes this one.
      if (latest.current === recordingPins)
        report(
          T(`Could not save shortcuts. ${message(e)}`, `ショートカットを保存できませんでした。${message(e)}`),
        );
    }
    return null;
  }, null);
  const toggle = (id: RecordingAction) => {
    report("");
    const next = pins.includes(id) ? pins.filter((key) => key !== id) : [...pins, id];
    if (!account) return setPref({ recordingPins: next });
    latest.current = next;
    startTransition(() => {
      preview(next);
      save(next);
    });
  };
  return { pins, toggle };
}

function useActions(folder: string | null) {
  const { session } = useApp();
  const recorder = useRecorderShortcut(session);
  const labels = {
    bot: [bot, T("Send a meeting bot", "会議にボットを送る"), T("Meeting bot", "ボット")],
    tab: [tab, T("Record tab audio", "タブの音声を録音"), T("Tab audio", "タブの音声")],
    screen: [screen, T("Record the screen", "画面を録画"), T("Screen", "画面を録画")],
    mic: [microphone, T("Record with microphone", "マイクで録音"), T("Mic", "マイク")],
    upload: [upload, T("Upload a file", "ファイルをアップロード"), T("Upload", "アップロード")],
    url: [link, T("Transcribe from a URL", "URLから文字起こし"), "URL"],
  } as const;
  const actions = useWays(folder).map(({ id, run, why, hint }): Action => {
    const [icon, label, short] = labels[id];
    return { id, icon, label, short, run, note: why ?? hint };
  });
  actions.push({
    id: "recorder",
    icon: wave,
    shortcutIcon: recorder ? bluetooth : wave,
    label: T("Import from a recorder", "レコーダーから取り込む"),
    short: recorder?.label ?? T("Recorders", "レコーダー"),
    to: recorder?.to ?? "/recorders",
  });
  return actions;
}

const bars = [3, 8, 12, 7, 5, 14, 25, 17, 9, 5, 13, 23, 32, 22, 15, 8, 4, 10];

function navigate(e: KeyboardEvent<HTMLDialogElement>) {
  const target = e.target as HTMLElement;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const row = target.closest(".record-option");
    const selector = e.key === "ArrowRight" ? ".record-pin" : ".record-choice:not(:disabled)";
    if (row) {
      e.preventDefault();
      row.querySelector<HTMLElement>(selector)?.focus();
    }
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const selector = target.matches(".record-pin") ? ".record-pin" : ".record-choice:not(:disabled)";
  const choices = [...e.currentTarget.querySelectorAll<HTMLElement>(selector)];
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

function Chooser({
  actions,
  anchor,
  dismiss,
  problem,
  pins,
  toggle,
}: {
  actions: Action[];
  anchor: HTMLButtonElement;
  dismiss: () => void;
  problem: string;
} & ReturnType<typeof useRecordingPins>) {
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
    dialog.querySelector<HTMLElement>(".record-choice:not(:disabled)")?.focus({ preventScroll: true });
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
      anchor.focus({ preventScroll: true });
    };
  }, [anchor]);
  const choice = (id: RecordingAction) => {
    const action = actions.find((a) => a.id === id);
    if (!action) return null;
    const on = pins.includes(id);
    const title = on
      ? T(`Unpin ${action.label}`, `「${action.label}」のピン留めを解除`)
      : T(`Pin ${action.label}`, `「${action.label}」をピン留め`);
    const content = (
      <>
        <span>
          <Icon icon={action.icon} width={20} />
        </span>
        <span>
          {action.label}
          {action.note && <small>{action.note}</small>}
        </span>
      </>
    );
    return (
      <div className="record-option">
        {action.to ? (
          <Link className="record-choice" to="/recorders" onClick={dismiss}>
            {content}
          </Link>
        ) : (
          <button
            type="button"
            className="record-choice"
            disabled={!action.run}
            onClick={() => {
              dismiss();
              action.run?.();
            }}
          >
            {content}
          </button>
        )}
        <button
          type="button"
          className="record-pin"
          title={title}
          aria-label={title}
          aria-pressed={on}
          onClick={() => toggle(id)}
        >
          <Icon icon={on ? pinned : pin} width={18} />
        </button>
      </div>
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
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        {choice("bot")}
        {choice("tab")}
        {choice("screen")}
        {choice("mic")}
        <h2>{T("Import", "取り込み")}</h2>
        {choice("upload")}
        {choice("url")}
        {choice("recorder")}
      </div>
    </dialog>
  );
}

export function RecordingControls({ folder }: { folder: string | null }) {
  const { dialog, say } = useApp();
  const actions = useActions(folder);
  const [problem, setProblem] = useState("");
  const { pins, toggle } = useRecordingPins(setProblem);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (dialog) setAnchor(null);
  }, [dialog]);
  useEffect(() => {
    if (!anchor && problem) {
      say(problem, true);
      setProblem("");
    }
  }, [anchor, problem, say]);
  return (
    <div className="record-controls">
      {pins.map((id) => {
        // An action may be unavailable on this device. Keep its place in the saved order.
        const action = actions.find((a) => a.id === id);
        if (!action) return null;
        const content = (
          <>
            <Icon icon={action.shortcutIcon ?? action.icon} />
            <span>{action.short}</span>
          </>
        );
        return action.to ? (
          <Link
            key={id}
            className="record-shortcut"
            to={action.to}
            aria-label={action.short}
            title={action.short}
          >
            {content}
          </Link>
        ) : (
          <button
            key={id}
            className="record-shortcut"
            type="button"
            onClick={action.run}
            disabled={!action.run}
            aria-label={action.label}
            title={action.note ?? action.label}
          >
            {content}
          </button>
        );
      })}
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
      {anchor && !dialog && (
        <Chooser
          anchor={anchor}
          actions={actions}
          pins={pins}
          toggle={toggle}
          problem={problem}
          dismiss={() => {
            setProblem("");
            setAnchor(null);
          }}
        />
      )}
    </div>
  );
}
