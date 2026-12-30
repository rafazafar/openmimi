import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "@iconify/react/offline";
import action from "@iconify-icons/solar/check-circle-linear";
import clear from "@iconify-icons/solar/close-circle-bold";
import decision from "@iconify-icons/solar/flag-2-linear";
import filters from "@iconify-icons/solar/tuning-2-linear";
import folder from "@iconify-icons/solar/folder-linear";
import magnifier from "@iconify-icons/solar/magnifier-linear";
import play from "@iconify-icons/solar/play-bold";
import { gsap } from "gsap";
import type { Session } from "../shared/accounts";
import type { KnowledgeHit } from "../shared/knowledge";
import { folderPath, type Folder } from "../shared/library";
import type { MeetingListItem } from "../shared/meetings";
import { clock } from "../shared/transcript";
import { knowledgeApi } from "./api/knowledge";
import { libraryApi } from "./api/library";
import { message, N, noProject, length, T, TT, when } from "./prefs";
import { useApp } from "./store";
import { Link } from "./ui";
import { ProjectFilter, projectsFirst, RecordingIcon, useListWheel } from "./WorkspaceList";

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

type Search = { q: string; scope: FindScope; project: string; speaker: string; active: number };
type Result = {
  to: string;
  icon: ReactNode;
  title: string;
  detail?: string;
  meta: string;
  at?: number;
  date?: number;
};
type Matches = { key: string; list: MeetingListItem[]; knowledge: KnowledgeHit[]; problem: string };

// The browser history entry keeps only an opaque marker. The search stays in the current session.
const previous = new WeakMap<Session, { marker: string; search: Search }>();
export function useFindReturn() {
  const { session, show, dialog } = useApp();
  useEffect(() => {
    const restore = (event: PopStateEvent) => {
      const saved = previous.get(session);
      if (!saved || event.state?.find !== saved.marker || dialog) return;
      previous.delete(session);
      show(<QuickFind initial={saved.search} />);
    };
    addEventListener("popstate", restore);
    return () => removeEventListener("popstate", restore);
  }, [session, show, dialog]);
}

/** Keep the title intact. Center the excerpt on the first hit in a long segment. */
function highlight(text: string, query: string, excerpt = false) {
  if (!query) return text;
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return text;
  const from = excerpt ? Math.max(0, at - 26) : 0,
    end = excerpt ? at + query.length + 90 : text.length;
  return (
    <>
      {from > 0 && "…"}
      {text.slice(from, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length, end)}
      {end < text.length && "…"}
    </>
  );
}

function meetingResult(m: MeetingListItem, query: string, folders: Folder[]): Result {
  const params = query ? "?q=" + encodeURIComponent(query) : "";
  const at = m.match && m.matchAt != null ? m.matchAt : undefined;
  const project = folderPath(folders, m.folderId)[0]?.name ?? noProject();
  return {
    to: `/m/${m.id}${params}${at === undefined ? "" : "#t=" + Math.floor(at)}`,
    icon: <RecordingIcon type={m.contentType} />,
    title: m.name,
    detail: m.match || undefined,
    meta: m.match
      ? m.matchSpeaker || project
      : [project, m.duration !== null ? length(m.duration) : ""].filter(Boolean).join(" · "),
    date: m.createdAt,
    at,
  };
}
const isAction = (k: KnowledgeHit) => k.kind === "action" || k.kind === "deadline";
function knowledgeResult(k: KnowledgeHit): Result {
  return {
    to: `/folders/${k.projectId}/knowledge#entry=${k.id}`,
    icon: (
      <span className={"media-tile " + (isAction(k) ? "action" : "decision")}>
        <Icon icon={isAction(k) ? action : decision} width={21} />
      </span>
    ),
    title: k.title,
    detail: k.detail || undefined,
    meta: [TT(KIND_LABEL[k.kind]), k.projectName, k.owner, k.due].filter(Boolean).join(" · "),
    date: k.at,
  };
}

function useMatches(query: string, project: string, speaker: string) {
  const [found, setFound] = useState<Matches | null>(null),
    [request, retry] = useState(0);
  const key = JSON.stringify([query, project, speaker, request]);
  useEffect(() => {
    let stale = false;
    const run = async () => {
      const recent = !query && !speaker;
      const [meetings, knowledge] = await Promise.allSettled([
        recent
          ? libraryApi.list({ view: "recent", project: project || undefined })
          : libraryApi.search(query, { folder: project || undefined, speaker: speaker || undefined }),
        query && !speaker ? knowledgeApi.search(query, project || undefined) : Promise.resolve([]),
      ]);
      if (stale) return;
      setFound({
        key,
        list: meetings.status === "fulfilled" ? meetings.value : [],
        knowledge: knowledge.status === "fulfilled" ? knowledge.value : [],
        problem:
          meetings.status === "rejected"
            ? message(meetings.reason)
            : knowledge.status === "rejected"
              ? message(knowledge.reason)
              : "",
      });
    };
    const timer = setTimeout(() => void run(), query || speaker ? 180 : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, project, speaker, key]);
  return { matches: found?.key === key ? found : null, retry: () => retry((n) => n + 1) };
}

export function QuickFind({ initial }: { initial?: Search }) {
  const { show, session, folders, gone } = useApp(),
    [q, setQ] = useState(initial?.q ?? ""),
    [scope, setScope] = useState<FindScope>(initial?.scope ?? "all"),
    [project, setProject] = useState(initial?.project ?? ""),
    [speaker, setSpeaker] = useState(initial?.speaker ?? ""),
    [active, setActive] = useState(initial?.active ?? 0),
    [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    list = useRef<HTMLUListElement>(null);
  const query = q.trim(),
    includeMeetings = scope === "meetings" || scope === "all",
    voice = includeMeetings ? speaker.trim() : "",
    recent = !query && !voice,
    projects = projectsFirst(folders ?? []),
    projectName = projects.find((f) => f.id === project)?.name;
  const { matches, retry } = useMatches(query, project, voice);
  const scopes = {
    all: T("All", "すべて"),
    meetings: T("Meetings", "会議"),
    actions: T("Actions", "対応事項"),
    decisions: T("Decisions", "決定事項"),
  };
  const results: Result[] = [];
  if (matches) {
    if (query && scope === "all" && !project && !voice) {
      for (const f of folders ?? [])
        if (f.name.toLowerCase().includes(query.toLowerCase()))
          results.push({
            to: "/folders/" + f.id,
            icon: (
              <span className="media-tile text">
                <Icon icon={folder} width={21} />
              </span>
            ),
            title: f.name,
            meta: f.root ? T("Project", "プロジェクト") : T("Folder", "フォルダ"),
          });
    }
    if (includeMeetings) {
      const records = matches.list.filter((m) => !gone.has(m.id)).slice(0, recent ? 8 : 100);
      for (const m of records) results.push(meetingResult(m, query, folders ?? []));
    }
    if (scope !== "meetings")
      for (const k of matches.knowledge) {
        if (scope === "actions" && !isAction(k)) continue;
        if (scope === "decisions" && !["decision", "question", "risk"].includes(k.kind)) continue;
        results.push(knowledgeResult(k));
      }
  }
  const count = results.length,
    current = Math.max(0, Math.min(active, count - 1));
  const close = () => show(null);
  useListWheel(scroll);
  useLayoutEffect(() => {
    const root = dialog.current!,
      viewport = window.visualViewport;
    const measure = () => {
      if (!viewport) return;
      root.style.setProperty("--visible-height", viewport.height + "px");
      root.style.setProperty("--visible-top", viewport.offsetTop + "px");
    };
    measure();
    viewport?.addEventListener("resize", measure);
    viewport?.addEventListener("scroll", measure);
    root.showModal();
    input.current?.focus({ preventScroll: true });
    const motion = gsap.matchMedia();
    motion.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.from(root, {
        opacity: 0,
        y: innerWidth > 620 ? -8 : 6,
        duration: 0.18,
        ease: "power3.out",
        clearProps: "transform,opacity",
      });
    });
    return () => {
      motion.revert();
      root.close();
      viewport?.removeEventListener("resize", measure);
      viewport?.removeEventListener("scroll", measure);
    };
  }, []);
  useLayoutEffect(() => {
    const wrapper = scroll.current!;
    if (!current) wrapper.scrollTop = 0;
    else list.current?.children[current]?.scrollIntoView({ block: "nearest" });
  }, [matches, scope]);
  const keyboard = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || !count) return;
    if (e.key === "Enter") {
      e.preventDefault();
      list.current?.querySelectorAll("a")[current]?.click();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (current + (e.key === "ArrowDown" ? 1 : -1) + count) % count;
      setActive(next);
      list.current?.children[next]?.scrollIntoView({ block: "nearest" });
    }
  };
  function remember(index: number) {
    const marker = crypto.randomUUID();
    history.replaceState({ ...history.state, find: marker }, "");
    previous.set(session, { marker, search: { q, scope, project, speaker, active: index } });
    close();
  }
  const date = new Intl.DateTimeFormat(T("en-US", "ja-JP"), { month: "short", day: "numeric" });
  const prompt = !includeMeetings && !query;
  const status = prompt
    ? T("Enter a search term", "検索語を入力してください")
    : !matches
      ? T("Searching…", "検索中…")
      : recent
        ? T("Recent", "最近")
        : N(count, "result", "results", "件の検索結果");
  const title = T("Quick Find", "クイック検索");
  const reset = () => {
    setActive(0);
    setSpeaker("");
    setProject("");
    input.current?.focus();
  };
  return (
    <dialog
      className="finder"
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="finder-panel">
        <div className="find-query">
          <Icon icon={magnifier} width={24} />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="find-results"
            aria-activedescendant={count ? `find-result-${current}` : undefined}
            aria-label={T(
              "Search titles, minutes, transcripts and knowledge",
              "タイトル、議事録、文字起こし、ナレッジを検索",
            )}
            placeholder={T("Search meetings, transcripts and more", "会議や文字起こしを検索")}
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={200}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={keyboard}
          />
          {q && (
            <button
              type="button"
              className="find-clear"
              aria-label={T("Clear search", "検索語を消去")}
              onClick={() => {
                setQ("");
                setActive(0);
                input.current?.focus();
              }}
            >
              <Icon icon={clear} width={20} />
            </button>
          )}
          <button
            type="button"
            className="find-close"
            title={T("Close Quick Find", "クイック検索を閉じる")}
            onClick={close}
          >
            <span>{T("Cancel", "キャンセル")}</span>
            <kbd>Esc</kbd>
          </button>
        </div>
        <div className="find-scopes" role="group" aria-label={T("Search categories", "検索対象")}>
          {(Object.keys(scopes) as FindScope[]).map((s) => (
            <button
              type="button"
              key={s}
              aria-pressed={s === scope}
              onClick={() => {
                setScope(s);
                setActive(0);
                input.current?.focus();
              }}
            >
              {scopes[s]}
            </button>
          ))}
          <button
            type="button"
            className="find-filters"
            aria-controls="find-fields"
            aria-expanded={expanded}
            aria-label={T("Filters", "絞り込み")}
            onClick={() => setExpanded(!expanded)}
          >
            <Icon icon={filters} width={19} />
            <span>{T("Filters", "絞り込み")}</span>
            {(project || voice) && <b>{Number(!!project) + Number(!!voice)}</b>}
          </button>
        </div>
        <div id="find-fields" hidden={!expanded}>
          <ProjectFilter
            projects={projects}
            value={project}
            change={(id) => {
              setProject(id);
              setActive(0);
            }}
          />
          {includeMeetings && (
            <input
              type="text"
              value={speaker}
              placeholder={T("Speaker", "話者")}
              maxLength={80}
              aria-label={T("Filter by speaker", "話者で絞り込む")}
              onChange={(e) => {
                setSpeaker(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  setExpanded(false);
                  input.current?.focus();
                }
              }}
            />
          )}
          <button type="button" className="link" onClick={reset}>
            {T("Reset", "リセット")}
          </button>
        </div>
        {!expanded && (project || voice) && (
          <div className="find-applied">
            {project && (
              <button
                type="button"
                aria-label={T("Clear project filter", "プロジェクトの絞り込みを解除")}
                onClick={() => {
                  setProject("");
                  setActive(0);
                  input.current?.focus();
                }}
              >
                <span>{projectName || T("Project", "プロジェクト")}</span>
                <Icon icon={clear} width={15} />
              </button>
            )}
            {voice && (
              <button
                type="button"
                aria-label={T("Clear speaker filter", "話者の絞り込みを解除")}
                onClick={() => {
                  setSpeaker("");
                  setActive(0);
                  input.current?.focus();
                }}
              >
                <span>{voice}</span>
                <Icon icon={clear} width={15} />
              </button>
            )}
          </div>
        )}
        <div ref={scroll} className="find-list">
          <div>
            <p className="find-status" role="status">
              {status}
            </p>
            {matches?.problem && (
              <p role="alert" className="problem">
                {matches.problem}
                <button type="button" className="link" onClick={retry}>
                  {T("Try again", "再試行")}
                </button>
              </p>
            )}
            <ul
              ref={list}
              role="listbox"
              id="find-results"
              aria-busy={!matches}
              aria-label={T("Search results", "検索結果")}
            >
              {results.map((r, i) => (
                <li key={r.to} role="presentation">
                  <Link
                    role="option"
                    id={`find-result-${i}`}
                    aria-selected={current === i}
                    tabIndex={-1}
                    to={r.to}
                    onPointerMove={(e) => {
                      if (e.pointerType === "mouse" && i !== current) setActive(i);
                    }}
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && !e.shiftKey) remember(i);
                    }}
                  >
                    {r.icon}
                    <span className="hit-data">
                      <b>{highlight(r.title, query)}</b>
                      {r.detail && <span className="hit-text">{highlight(r.detail, query, true)}</span>}
                      <span className="hit-info">
                        {r.at !== undefined && (
                          <span className="hit-time">
                            <Icon icon={play} width={11} />
                            {clock(r.at).padStart(5, "0")}
                          </span>
                        )}
                        <span>{highlight(r.meta, query)}</span>
                      </span>
                    </span>
                    {r.date != null && (
                      <time dateTime={new Date(r.date).toISOString()} title={when(r.date)}>
                        {date.format(r.date)}
                      </time>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
            {matches && !matches.problem && !count && !prompt && (
              <div className="find-empty">
                <Icon icon={magnifier} width={28} />
                <p>
                  {recent
                    ? T("No recent recordings", "最近の録音はありません")
                    : T("No results found", "検索結果がありません")}
                </p>
                {(project || voice) && (
                  <button className="link" type="button" onClick={reset}>
                    {T("Clear filters", "絞り込みを解除")}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        <footer className="find-keys">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {T("Navigate", "移動")}
          </span>
          <span>
            <kbd>↵</kbd> {T("Open", "開く")}
          </span>
          <span>
            <kbd>Esc</kbd> {T("Close", "閉じる")}
          </span>
        </footer>
      </div>
    </dialog>
  );
}
