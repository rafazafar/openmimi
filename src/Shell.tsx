import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon as Solar } from "@iconify/react/offline";
import check from "@iconify-icons/solar/check-circle-bold";
import warning from "@iconify-icons/solar/danger-circle-bold";
import { gsap } from "gsap";
import { clock } from "../shared/transcript";
import { Drawer } from "./Drawer";
import { Sidebar, useFold } from "./Sidebar";
import { useInstall } from "./install";
import { Avatar } from "./people";
import { MicrophoneSetup } from "./MicrophoneSetup";
import { QuickFind } from "./QuickFind";
import { setPref, spokenName, T, usePrefs } from "./prefs";
import type { Recorder } from "./recorder";
import { useApp } from "./store";
import { Dialog, go, Icon, IconButton, Link, Menu, useMedia, useWide, usePath } from "./ui";

export const Logo = () => (
  <span className="logo">
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.400"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M3.500 10v4M7.800 6.500v11M12 9.500v5M16.200 4v16M20.500 9v6" />
    </svg>
    openmimi
  </span>
);

export function NavigationDrawer({ close, children }: { close(): void; children?: ReactNode }) {
  const { show, session, dialog } = useApp();
  useEffect(() => {
    if (!session.signedIn || dialog) close();
  }, [dialog, session.signedIn, close]);
  return (
    <Drawer
      close={close}
      brand={
        <Link to="/" aria-label="OpenMimi">
          <Logo />
        </Link>
      }
    >
      {children ?? (
        <Sidebar
          onFind={() => {
            close();
            show(<QuickFind />);
          }}
        />
      )}
    </Drawer>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [folded, fold] = useFold("openmimi-sidebar"),
    [open, setOpen] = useState(false),
    wide = useWide(),
    rail = useMedia("(min-width: 821px) and (max-width: 1164px)"),
    path = usePath();
  useEffect(() => setOpen(false), [path, wide, rail]);
  return (
    <div className={`shell ${path === "/" ? "home-shell" : ""} ${wide && (folded || rail) ? "folded" : ""}`}>
      <TopBar open={open} onMenu={() => setOpen(true)} />
      {wide && <Sidebar folded={folded || rail} onFold={rail ? () => setOpen(true) : fold} />}
      {open && <NavigationDrawer close={() => setOpen(false)} />}
      <main>
        {!/^\/folders\/[^/]+\/(?:knowledge|about)$/.test(path) && <MicrophoneSetup />}
        {children}
      </main>
    </div>
  );
}

const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
function TopBar({ open, onMenu }: { open: boolean; onMenu: () => void }) {
  const { show } = useApp();
  return (
    <header className="topbar">
      <IconButton
        className="hamburger"
        icon="menu"
        label={T("Menu", "メニュー")}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={onMenu}
      />
      <Link to="/" className="brand" aria-label="OpenMimi">
        <Logo />
      </Link>
      <button
        type="button"
        className="find"
        title={T("Quick Find", "クイック検索")}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+k Control+k"
        onClick={() => show(<QuickFind />)}
      >
        <Icon n="search" />
        <span>{T("Quick Find", "クイック検索")}</span>
        <kbd aria-hidden="true">{mac ? "⌘" : "Ctrl"}</kbd>
        <kbd aria-hidden="true">K</kbd>
      </button>
      <AccountBar />
    </header>
  );
}
/** The workspace's own picture, or its first letter. */
export function WorkspaceLogo({ size }: { size: number }) {
  const w = useApp().session.workspace,
    box = { width: size, height: size, fontSize: size * 0.46, lineHeight: `${size}px` };
  return w?.logo ? (
    <img className="workspace-logo" src={`/api/workspace/logo?v=${w.logo}`} alt="" style={box} />
  ) : (
    <b className="workspace-logo" style={box} aria-hidden="true">
      {[...(w?.name ?? "OpenMimi")][0]!.toUpperCase()}
    </b>
  );
}
export function AccountBar() {
  const path = usePath();
  const { show, signOut, busy, session } = useApp(),
    prefs = usePrefs(),
    me = session.accounts ? session.me : null,
    install = useInstall();
  return (
    <div className="account">
      {path === "/" && (
        <IconButton
          icon="calendar"
          className="home-summary"
          label={T("Workspace overview", "ワークスペースの概要")}
          popoverTarget="home-overview"
        />
      )}
      <IconButton
        icon="help"
        label={T("Keyboard shortcuts", "キーボードショートカット")}
        onClick={() => show(<Shortcuts />)}
      />
      <Menu
        label={T("Account", "アカウント")}
        items={[
          me && {
            node: (
              <div className="whoami">
                <Avatar person={me} size={40} />
                <span>
                  <b>{me.name}</b>
                  <small>{me.email}</small>
                </span>
              </div>
            ),
          },
          me && null,
          { label: T("Settings", "設定"), icon: "gear", run: () => go("/settings") },
          install && {
            label: T("Install as an app", "アプリとしてインストール"),
            icon: "download",
            run: install,
          },
          { label: T("Meeting Bot", "会議ボット"), icon: "bot", run: () => go("/settings/bot") },
          null,
          { head: T("Display language", "表示言語") },
          { label: "English", on: prefs.lang === "en", run: () => setPref({ lang: "en" }) },
          { label: "日本語", on: prefs.lang === "ja", run: () => setPref({ lang: "ja" }) },
          null,
          {
            label: T("Transcription language", "文字起こし言語"),
            icon: "globe",
            hint: spokenName(prefs.spoken),
            run: () => go("/settings/preferences"),
          },
          null,
          {
            label: T("Sign out", "サインアウト"),
            icon: "out",
            hint: busy
              ? T("Finish the recording or upload first", "録音またはアップロードの完了後")
              : undefined,
            why: T("Finish the recording or upload first", "録音またはアップロードの完了後"),
            run: busy ? undefined : signOut,
          },
        ]}
      >
        <button
          type="button"
          className="workspace"
          title={T("Workspace and account", "ワークスペースとアカウント")}
        >
          <i className="sr">{T("Workspace and account", "ワークスペースとアカウント")} </i>
          <WorkspaceLogo size={28} />
          <span>
            {session.workspace?.name ?? "OpenMimi"}
            <small>{me ? me.name : T("Shared workspace", "共有ワークスペース")}</small>
          </span>
          <Icon n="down" size={14} />
          {me && <Avatar person={me} size={28} />}
        </button>
      </Menu>
    </div>
  );
}

function Shortcuts() {
  const { show } = useApp();
  return (
    <Dialog title={T("Keyboard shortcuts", "キーボードショートカット")} onClose={() => show(null)}>
      <dl className="keys">
        <div>
          <dt>{T("Quick Find", "クイック検索")}</dt>
          <dd>
            <kbd>{mac ? "⌘" : "Ctrl"}</kbd>
            <kbd>K</kbd>
          </dd>
        </div>
        <div>
          <dt>{T("Play or pause", "再生 / 一時停止")}</dt>
          <dd>
            <kbd>{mac ? "Option" : "Alt"}</kbd>
            <kbd>Space</kbd>
          </dd>
        </div>
        <div>
          <dt>{T("Save an edited line", "編集した行を保存")}</dt>
          <dd>
            <kbd>{mac ? "⌘" : "Ctrl"}</kbd>
            <kbd>Enter</kbd>
          </dd>
        </div>
        <div>
          <dt>{T("Cancel or close", "キャンセル / 閉じる")}</dt>
          <dd>
            <kbd>Esc</kbd>
          </dd>
        </div>
      </dl>
    </Dialog>
  );
}

function Live({ recorder }: { recorder: Recorder }) {
  const { warnings } = useApp();
  const [now, setNow] = useState(() => recorder.seconds());
  useEffect(() => {
    const t = setInterval(() => setNow(recorder.seconds()), 250);
    return () => clearInterval(t);
  }, [recorder]);
  return (
    <Link to="/recording" className={`now-recording ${warnings.length ? "bad" : ""}`}>
      <i aria-hidden="true" />
      <span>
        {T("Recording", "録音中")}
        {warnings.length > 0 && <small role="alert">{warnings.at(-1)}</small>}
      </span>
      <time>{clock(now)}</time>
    </Link>
  );
}
/** What is going on in the background, whichever page is open. */
export function Corner() {
  const { toast, hush, transfer, recorder, show, dialog } = useApp(),
    path = usePath(),
    message = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!toast || !message.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const entry = gsap.from(message.current, {
      opacity: 0,
      y: 6,
      duration: 0.2,
      ease: "power2.out",
      clearProps: "opacity,transform",
    });
    return () => {
      entry.revert();
    };
  }, [toast]);
  useEffect(() => {
    const find = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      /* Ctrl+K belongs to the Japanese input method on a Mac. */ if (
        (mac ? e.metaKey : e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        if (!dialog) show(<QuickFind />);
      }
    };
    addEventListener("keydown", find);
    return () => removeEventListener("keydown", find);
  }, [show, dialog]);
  return (
    <div className="corner">
      <div className="feedback" role={toast?.problem ? "alert" : "status"} aria-atomic="true">
        {toast && (
          <div className={`toast ${toast.problem ? "bad" : ""}`} ref={message}>
            <Solar icon={toast.problem ? warning : check} width={20} />
            <p>{toast.text}</p>
            {toast.act && (
              <button
                type="button"
                className="link act"
                onClick={() => {
                  hush();
                  toast.act!.run();
                }}
              >
                {toast.act.label}
              </button>
            )}
            <IconButton icon="x" size={14} label={T("Dismiss", "閉じる")} onClick={hush} />
          </div>
        )}
      </div>
      {transfer && (
        <div className="transfer" role="status">
          <p>
            <b>{T("Uploading", "アップロード中")}</b>
            <span>{Math.round(transfer.fraction * 100)}%</span>
          </p>
          <p className="file">{transfer.name}</p>
          <progress value={transfer.fraction} aria-label={T("Upload progress", "アップロードの進み具合")} />
          <small>{T("Keep this tab open.", "このタブを閉じないでください。")}</small>
        </div>
      )}
      {recorder && path !== "/recording" && <Live recorder={recorder} />}
    </div>
  );
}
