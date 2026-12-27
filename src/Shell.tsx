import { type ReactNode, useEffect, useRef, useState } from "react";
import type { KnowledgeHit } from "../shared/knowledge";
import { clock } from "../shared/transcript";
import { folderPath } from "../shared/library";
import { type MeetingListItem } from "../shared/meetings";
import { knowledgeApi } from "./api/knowledge";
import { libraryApi } from "./api/library";
import { useInstall } from "./install";
import { Avatar } from "./people";
import { MicrophoneSetup } from "./MicrophoneSetup";
import { message, setPref, spokenName, T, usePrefs, when } from "./prefs";
import type { Recorder } from "./recorder";
import { useApp, useMeetings } from "./store";
import {
  Dialog,
  FileIcon,
  go,
  Icon,
  IconButton,
  type IconName,
  Link,
  Menu,
  Off,
  PlaceIcon,
  useEscape,
  usePath,
} from "./ui";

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

const FOLDED = "openmimi-sidebar";
export function Shell({ children }: { children: ReactNode }) {
  const [folded, setFolded] = useState(() => {
      try {
        return localStorage.getItem(FOLDED) === "1";
      } catch {
        return false;
      }
    }),
    [open, setOpen] = useState(false),
    path = usePath();
  useEffect(() => setOpen(false), [path]);
  useEscape(open, () => setOpen(false));
  const fold = () => {
    setFolded(!folded);
    try {
      localStorage.setItem(FOLDED, folded ? "0" : "1");
    } catch {
      /* lasts until reload */
    }
  };
  return (
    <div className={`shell ${folded ? "folded" : ""} ${open ? "drawer-open" : ""}`}>
      <TopBar onMenu={() => setOpen(true)} />
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <Sidebar folded={folded} onFold={fold} />
      <main>
        {!/^\/folders\/[^/]+\/(?:knowledge|about)$/.test(path) && <MicrophoneSetup />}
        {children}
      </main>
    </div>
  );
}

function Item({
  to,
  icon,
  children,
  on,
  within,
}: {
  to?: string;
  icon: IconName;
  children: string;
  on?: boolean;
  /** What is open is listed under this. */ within?: boolean;
}) {
  const inside = (
    <>
      <Icon n={icon} />
      <span>{children}</span>
    </>
  );
  return to ? (
    <Link
      to={to}
      className={`nav-item ${within ? "within" : ""}`}
      aria-current={on ? "page" : undefined}
      title={children}
    >
      {inside}
    </Link>
  ) : (
    <Off className="nav-item" label={children}>
      {inside}
    </Off>
  );
}
/** The way to all projects, with the starred ones under it. */
function Projects({ folded }: { folded?: boolean }) {
  const { folders } = useApp(),
    path = usePath(),
    open = path.startsWith("/folders/")
      ? folderPath(folders ?? [], path.split("/")[2] ?? null)[0]?.id
      : undefined;
  const starred = folded ? [] : (folders ?? []).filter((f) => f.root && f.starred),
    within = starred.some((f) => f.id === open);
  return (
    <div className="nav-list projects">
      <Item
        to="/records"
        icon="project"
        on={/^\/(records|folders)/.test(path) && path !== "/records/starred" && !within}
        within={within}
      >
        {T("Projects", "プロジェクト")}
      </Item>
      {starred.map((f) => (
        <Link
          key={f.id}
          to={`/folders/${f.id}`}
          className="nav-item sub"
          aria-current={f.id === open ? "page" : undefined}
          title={f.name}
        >
          <PlaceIcon project />
          <span>{f.name}</span>
        </Link>
      ))}
    </div>
  );
}
const CLOSED = "openmimi-starred-closed";
/** Starred folders and records, listed under a heading that folds. Starred projects are under Projects. */
function Starred({ folded }: { folded?: boolean }) {
  const { list } = useMeetings({ view: "starred" }),
    { folders } = useApp(),
    path = usePath(),
    [closed, setClosed] = useState(() => {
      try {
        return localStorage.getItem(CLOSED) === "1";
      } catch {
        return false;
      }
    });
  const all = [
    ...(folders ?? [])
      .filter((f) => f.starred && !f.root)
      .map((f) => ({ id: f.id, name: f.name, to: `/folders/${f.id}`, icon: <PlaceIcon project={false} /> })),
    ...(list ?? []).map((m) => ({
      id: m.id,
      name: m.name,
      to: `/m/${m.id}`,
      icon: <FileIcon type={m.contentType} />,
    })),
  ].slice(0, 20);
  const fold = () => {
    setClosed(!closed);
    try {
      localStorage.setItem(CLOSED, closed ? "0" : "1");
    } catch {
      /* lasts until reload */
    }
  };
  return (
    <div className="nav-list">
      <div className="nav-row">
        <Item to="/records/starred" icon="star" on={path === "/records/starred"}>
          {T("Starred", "スター付き")}
        </Item>
        {!folded && all.length > 0 && (
          <IconButton
            icon={closed ? "down" : "up"}
            size={14}
            label={closed ? T("Show starred", "スター付きを表示") : T("Hide starred", "スター付きを隠す")}
            aria-expanded={!closed}
            onClick={fold}
          />
        )}
      </div>
      {!folded &&
        !closed &&
        all.map((x) => (
          <Link
            key={x.id}
            to={x.to}
            className="nav-item sub"
            aria-current={path === x.to ? "page" : undefined}
            title={x.name}
          >
            {x.icon}
            <span>{x.name}</span>
          </Link>
        ))}
    </div>
  );
}
export function Sidebar({ folded, onFold }: { folded?: boolean; onFold?: () => void }) {
  const path = usePath();
  return (
    <nav className="sidebar" aria-label={T("Main", "メイン")}>
      <Item to="/" icon="home" on={path === "/"}>
        {T("Home", "ホーム")}
      </Item>
      <Projects folded={folded} />
      <Item to="/ask" icon="spark" on={path.startsWith("/ask")}>
        {T("Ask AI", "AIに質問")}
      </Item>
      <Item to="/events" icon="calendar" on={path === "/events"}>
        {T("Upcoming events", "今後の予定")}
      </Item>
      <hr />
      <Starred folded={folded} />
      <span className="push" />
      <Item to="/recorders" icon="wave" on={path === "/recorders"}>
        {T("Recorders", "レコーダー")}
      </Item>
      <Item to="/integrations" icon="apps" on={path === "/integrations"}>
        {T("Integrations & Apps", "連携とアプリ")}
      </Item>
      <Item to="/settings" icon="gear">
        {T("Settings", "設定")}
      </Item>
      {onFold && (
        <button
          type="button"
          className="nav-item fold"
          onClick={onFold}
          title={folded ? T("Expand", "開く") : T("Collapse", "折りたたむ")}
        >
          <Icon n={folded ? "unfold" : "fold"} />
          <span>{T("Collapse", "折りたたむ")}</span>
        </button>
      )}
    </nav>
  );
}

const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
function TopBar({ onMenu }: { onMenu: () => void }) {
  const { show } = useApp();
  return (
    <header className="topbar">
      <IconButton className="hamburger" icon="menu" label={T("Menu", "メニュー")} onClick={onMenu} />
      <Link to="/" className="brand" aria-label="OpenMimi">
        <Logo />
      </Link>
      <button type="button" className="find" onClick={() => show(<QuickFind />)}>
        <Icon n="search" />
        <span>{T("Quick Find", "クイック検索")}</span>
        <kbd>{mac ? "⌘" : "Ctrl"}</kbd>
        <kbd>K</kbd>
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
  const { show, signOut, busy, session } = useApp(),
    prefs = usePrefs(),
    me = session.accounts ? session.me : null,
    install = useInstall();
  return (
    <div className="account">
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
          aria-label={T("Workspace and account", "ワークスペースとアカウント")}
        >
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

type FindScope = "all" | "meetings" | "actions" | "decisions";
const KIND_LABEL: Record<KnowledgeHit["kind"], [string, string]> = {
  action: ["Action", "対応事項"],
  deadline: ["Deadline", "期限"],
  decision: ["Decision", "決定事項"],
  question: ["Question", "確認事項"],
  person: ["Person", "関係者"],
  term: ["Term", "用語"],
  risk: ["Risk", "リスク"],
  scope: ["Scope", "対象範囲"],
  overview: ["Update", "状況"],
};

/** Finds folders by name, meetings by title/minutes/transcript, and project knowledge entries. */
export function QuickFind() {
  const { show, folders, gone } = useApp(),
    [q, setQ] = useState(""),
    [scope, setScope] = useState<FindScope>("all"),
    [project, setProject] = useState(""),
    [speaker, setSpeaker] = useState(""),
    [found, setFound] = useState<{
      key: string;
      list: MeetingListItem[];
      knowledge: KnowledgeHit[];
    } | null>(null),
    [problem, setProblem] = useState(""),
    list = useRef<HTMLUListElement>(null);
  const query = q.trim(),
    speakerQuery = speaker.trim(),
    key = `${query}\0${project}\0${speakerQuery}`;
  const roots = (folders ?? []).filter((f) => f.root);
  useEffect(() => {
    let stale = false;
    const t = setTimeout(
      () => {
        const meetingsReq = libraryApi.search(query, {
          folder: project || undefined,
          speaker: speakerQuery || undefined,
        });
        const knowledgeReq =
          query && !speakerQuery ? knowledgeApi.search(query, project || undefined) : Promise.resolve([]);
        Promise.all([meetingsReq, knowledgeReq.catch(() => [] as KnowledgeHit[])]).then(
          ([r, k]) => {
            if (!stale) {
              setFound({ key, list: r, knowledge: k });
              setProblem("");
            }
          },
          (e) => {
            if (!stale) setProblem(message(e));
          },
        );
      },
      query || speakerQuery ? 200 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [key, query, project, speakerQuery]);
  const places =
      query && scope === "all" && !project && !speakerQuery
        ? (folders ?? []).filter((f) => f.name.toLowerCase().includes(query.toLowerCase()))
        : [],
    meetings =
      scope === "all" || scope === "meetings"
        ? (found?.list ?? []).filter((m) => !gone.has(m.id)).slice(0, query || speakerQuery ? 100 : 8)
        : [],
    knowledgeHits = (found?.knowledge ?? []).filter((k) => {
      if (scope === "meetings") return false;
      if (scope === "actions") return k.kind === "action" || k.kind === "deadline";
      if (scope === "decisions") return k.kind === "decision" || k.kind === "risk" || k.kind === "question";
      return true;
    });
  const step = (e: React.KeyboardEvent, by: number) => {
    const all = [...(list.current?.querySelectorAll("a") ?? [])],
      i = all.indexOf(document.activeElement as HTMLAnchorElement);
    if (!all.length) return;
    e.preventDefault();
    if (i + by < 0) document.querySelector<HTMLElement>(".finder input")?.focus();
    else all[Math.min(all.length - 1, i + by)]?.focus();
  };
  const close = () => show(null);
  const meetingTarget = (m: MeetingListItem) => {
    const params = query ? `?q=${encodeURIComponent(query)}` : "",
      hash = m.matchAt != null ? `#t=${Math.floor(m.matchAt)}` : "";
    return `/m/${m.id}${params}${hash}`;
  };
  return (
    <Dialog
      title={T("Quick Find", "クイック検索")}
      wide
      onClose={close}
      onSubmit={() => {
        if (found?.key === key) list.current?.querySelector("a")?.click();
      }}
    >
      <div
        className="finder"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown") step(e, 1);
          if (e.key === "ArrowUp") step(e, -1);
        }}
      >
        <label className="search">
          <Icon n="search" />
          <input
            type="search"
            aria-label={T(
              "Search titles, minutes, transcripts and knowledge",
              "タイトル・議事録・文字起こし・ナレッジを検索",
            )}
            placeholder={T(
              "Search titles, minutes, transcripts and knowledge",
              "タイトル・議事録・文字起こし・ナレッジを検索",
            )}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <div className="finder-filters" role="group" aria-label={T("Filter search", "検索フィルター")}>
          {(
            [
              ["all", T("All", "すべて")],
              ["meetings", T("Meetings", "記録")],
              ["actions", T("Actions", "対応事項")],
              ["decisions", T("Decisions", "決定事項")],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              className={`finder-chip ${scope === v ? "on" : ""}`}
              aria-pressed={scope === v}
              onClick={() => setScope(v)}
            >
              {label}
            </button>
          ))}
          {roots.length > 0 && (
            <select
              className="finder-select"
              aria-label={T("Filter by project", "プロジェクトで絞り込む")}
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">{T("All projects", "すべてのプロジェクト")}</option>
              {roots.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
          {(scope === "all" || scope === "meetings") && (
            <input
              type="search"
              className="finder-speaker"
              aria-label={T("Filter by speaker", "話者で絞り込む")}
              placeholder={T("Speaker…", "話者…")}
              value={speaker}
              onChange={(e) => setSpeaker(e.target.value)}
            />
          )}
        </div>
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
        {!query && !speakerQuery && meetings.length > 0 && <p className="list-head">{T("Recent", "最近")}</p>}
        <ul ref={list} aria-busy={found?.key !== key}>
          {places.map((f) => (
            <li key={f.id}>
              <Link to={`/folders/${f.id}`} onClick={close}>
                <PlaceIcon project={f.root} />
                <span className="name">{f.name}</span>
              </Link>
            </li>
          ))}
          {knowledgeHits.map((k) => (
            <li key={`k-${k.projectId}-${k.id}`}>
              <Link to={`/folders/${k.projectId}/knowledge#entry=${k.id}`} onClick={close}>
                <Icon n={k.kind === "action" || k.kind === "deadline" ? "todo" : "spark"} />
                <span className="name">
                  <span className="kind-tag">{T(KIND_LABEL[k.kind][0], KIND_LABEL[k.kind][1])}</span>{" "}
                  {k.title}
                  {(k.detail || k.owner || k.due) && (
                    <span className="match">
                      {[k.projectName, k.owner, k.due, k.detail].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </span>
                <span className="meta">{when(k.at)}</span>
              </Link>
            </li>
          ))}
          {meetings.map((m) => (
            <li key={m.id}>
              <Link to={meetingTarget(m)} onClick={close}>
                <FileIcon type={m.contentType} />
                <span className="name">
                  {m.name}
                  {m.match && (
                    <span className="match">
                      {m.matchAt != null && <span className="at-badge">{clock(m.matchAt)}</span>}{" "}
                      {around(m.match, query)}
                    </span>
                  )}
                </span>
                <span className="meta">{when(m.createdAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
        {(query || speakerQuery) &&
          found?.key === key &&
          !places.length &&
          !meetings.length &&
          !knowledgeHits.length && (
            <p className="none">{T("No results found.", "一致する記録がありません。")}</p>
          )}
      </div>
    </Dialog>
  );
}
/** Shows the words around a search hit, because the hit may be far into a long paragraph. */
function around(text: string, query: string) {
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return text;
  const from = Math.max(0, at - 24);
  return (
    <>
      {from > 0 && "…"}
      {text.slice(from, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length, at + query.length + 80)}
    </>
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
    path = usePath();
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
      <div role={toast?.problem ? "alert" : "status"}>
        {toast && (
          <div className={`toast ${toast.problem ? "bad" : ""}`}>
            <Icon n={toast.problem ? "alert" : "check"} />
            <p>{toast.text}</p>
            {toast.act && (
              <button
                type="button"
                className="link act"
                onClick={() => {
                  toast.act!.run();
                  hush();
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
