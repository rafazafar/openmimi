import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import mimi from "./mimi.webp";
import { T } from "./prefs";
import { mobile } from "./recorder";
import { useApp } from "./store";
import { Icon } from "./ui";

const desktop = matchMedia("(min-width: 821px) and (pointer: fine)");
const subscribe = (update: () => void) => {
  desktop.addEventListener("change", update);
  return () => desktop.removeEventListener("change", update);
};
const REMINDER = "openmimi-microphone-reminder";
const HALF_HOUR = 30 * 60 * 1000;
function deadline() {
  try {
    const time = Number(localStorage.getItem(REMINDER));
    return time > Date.now() ? time : 0;
  } catch {
    return 0;
  }
}

/** Only the signed-in workspace mounts this. Public links have their own layout. */
export function MicrophoneSetup() {
  const { session } = useApp(),
    wide = useSyncExternalStore(subscribe, () => desktop.matches);
  if (!session.signedIn || !wide || mobile || !navigator.mediaDevices?.getUserMedia) return null;
  return <Reminder />;
}

function useMicrophoneAccess() {
  const { recorder } = useApp();
  const [access, setAccess] = useState<PermissionState | null>(null);
  useEffect(() => {
    let active = true,
      permission: PermissionStatus | undefined;
    const changed = () => {
      if (permission) setAccess(permission.state);
    };
    // A browser that cannot query this permission can still reveal an allowed input by name.
    const checkDevices = async () => {
      const devices = await navigator.mediaDevices.enumerateDevices?.().catch(() => []);
      if (active) setAccess(devices?.some((d) => d.kind === "audioinput" && d.label) ? "granted" : "prompt");
    };
    const check = async () => {
      try {
        permission = await navigator.permissions.query({ name: "microphone" as PermissionName });
      } catch {
        if (active) {
          addEventListener("focus", checkDevices);
          void checkDevices();
        }
        return;
      }
      if (!active) return;
      permission.addEventListener("change", changed);
      changed();
    };
    void check();
    return () => {
      active = false;
      permission?.removeEventListener("change", changed);
      removeEventListener("focus", checkDevices);
    };
  }, [recorder]);
  return [access, setAccess] as const;
}

function Reminder() {
  const { busy, dialog } = useApp();
  const [access, setAccess] = useMicrophoneAccess(),
    [until, setUntil] = useState(deadline);
  const [waiting, setWaiting] = useState(false),
    [problem, setProblem] = useState("");
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === REMINDER) setUntil(deadline());
    };
    addEventListener("storage", sync);
    return () => removeEventListener("storage", sync);
  }, []);
  useEffect(() => {
    if (!until) return;
    const timer = window.setTimeout(() => setUntil(0), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  const later = () => {
    const next = Date.now() + HALF_HOUR;
    setUntil(next);
    setProblem("");
    try {
      localStorage.setItem(REMINDER, String(next));
    } catch {
      /* Keep the timer in this tab. */
    }
  };
  const allow = async () => {
    setWaiting(true);
    setProblem("");
    setUntil(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setAccess("granted");
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotAllowedError") setAccess("denied");
      else
        setProblem(
          e instanceof DOMException && e.name === "NotFoundError"
            ? T(
                "No microphone was found. Connect a microphone and try again.",
                "マイクが見つかりません。マイクを接続して、もう一度お試しください。",
              )
            : T(
                "The microphone is unavailable. Check your input device and try again.",
                "マイクを使用できません。入力機器を確認して、もう一度お試しください。",
              ),
        );
    } finally {
      setWaiting(false);
    }
  };
  const blocked = access === "denied",
    popup = !until && !busy && !dialog;
  const ref = useRef<HTMLDialogElement>(null);
  const visible = access !== null && access !== "granted" && popup;
  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    d.showModal();
    return () => d.close();
  }, [visible]);
  if (!access || access === "granted") return null;
  if (!popup)
    return (
      <section className="mic-notice" aria-label={T("Microphone setup", "マイクの設定")}>
        <Icon n="micOff" size={21} />
        <p>
          <strong>
            {blocked
              ? T("Microphone access is blocked.", "マイクの使用がブロックされています。")
              : T("Microphone access is off.", "マイクの使用が許可されていません。")}
          </strong>
          {blocked
            ? T(
                "Check your browser settings before your next meeting.",
                "会議の前にブラウザの設定を確認してください。",
              )
            : T("Set it up before your next meeting.", "会議の前に設定してください。")}
        </p>
        {!busy && (
          <button type="button" disabled={waiting} onClick={blocked ? () => setUntil(0) : allow}>
            {blocked ? T("How to allow access", "許可する方法") : T("Allow access", "マイクを許可")}
            <Icon n="right" size={15} />
          </button>
        )}
      </section>
    );
  return (
    <dialog
      className="mic-setup"
      ref={ref}
      aria-labelledby="mic-title"
      aria-describedby="mic-description mic-privacy"
      onCancel={(e) => {
        e.preventDefault();
        later();
      }}
    >
      <div className="mic-art">
        <img src={mimi} alt="" width="270" height="180" />
      </div>
      <h2 id="mic-title" tabIndex={-1} autoFocus>
        {blocked
          ? T("Microphone access is blocked", "マイクの使用がブロックされています")
          : T("Set up your microphone", "マイクの設定")}
      </h2>
      <p id="mic-description">
        {blocked
          ? T(
              "Open the site settings beside the address bar. Set Microphone to Allow, then try again. Also check your system settings.",
              "アドレスバーの横でサイトの設定を開き、マイクの使用を許可してください。端末の設定も確認してください。",
            )
          : T(
              "Allow access before your meeting in case you need to restart your browser.",
              "ブラウザの再起動が必要な場合があります。会議の前にマイクの使用を許可してください。",
            )}
      </p>
      <small id="mic-privacy">
        <Icon n="lock" size={15} />
        {T("This won’t start a recording.", "録音は開始しません。")}
      </small>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <button type="button" className="button primary" disabled={waiting} onClick={allow}>
        <Icon n="mic" size={19} />
        {waiting
          ? T("Waiting for access…", "許可を待っています…")
          : blocked
            ? T("Check access again", "もう一度確認")
            : T("Allow microphone access", "マイクの使用を許可")}
      </button>
      <button type="button" className="button plain" onClick={later}>
        <Icon n="clock" size={17} />
        {T("Remind me in 30 minutes", "30分後に再通知")}
      </button>
    </dialog>
  );
}
