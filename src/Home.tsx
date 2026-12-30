import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon as Solar } from "@iconify/react/offline";
import arrow from "@iconify-icons/solar/arrow-down-linear";
import sortDown from "@iconify-icons/solar/sort-from-top-to-bottom-linear";
import sortUp from "@iconify-icons/solar/sort-from-bottom-to-top-linear";
import chevron from "@iconify-icons/solar/alt-arrow-down-linear";
import star from "@iconify-icons/solar/star-bold";
import { type Folder, type Usage, type View, folderPath } from "../shared/library";
import type { MeetingListItem } from "../shared/meetings";
import { reportsApi } from "./api/reports";
import { TodaysEvents } from "./Calendar";
import {
  drag,
  Failed,
  folderItems,
  foldersIn,
  kind,
  type Kind,
  Loading,
  MeetingMenu,
  Private,
  Rescued,
  SelectionActions,
  useActions,
  useTitle,
  views,
} from "./Library";
import { length, noProject, size, stateName, T, when } from "./prefs";
import { RecordingControls } from "./RecordingControls";
import { RecorderPromo } from "./recorders/RecorderPromo";
import { botPhase } from "./Runners";
import { useApp, useMeetings } from "./store";
import { Checkbox, Empty, IconButton, Link, Menu, PlaceIcon, SharedTag, useEscape, useWide } from "./ui";
import { ProjectFilter, projectsFirst, RecordingIcon, useListWheel } from "./WorkspaceList";

type Media = Exclude<Kind, "folder">;
const asTime = (date: Date) =>
  [date.getHours(), date.getMinutes()].map((x) => String(x).padStart(2, "0")).join(":");
const dayStart = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

function useDayLabels() {
  const [today, setToday] = useState(() => dayStart(Date.now()));
  useEffect(() => {
    const next = new Date(today);
    next.setDate(next.getDate() + 1);
    const refresh = () => setToday(dayStart(Date.now()));
    const timer = setTimeout(refresh, Math.max(0, next.getTime() - Date.now() + 100));
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [today]);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const format = (year: boolean) =>
    new Intl.DateTimeFormat(T("en-US", "ja-JP"), {
      weekday: T("long", "short") as "long" | "short",
      day: "numeric",
      month: "short",
      year: year ? "numeric" : undefined,
    });
  const full = format(true),
    short = format(false),
    year = new Date(today).getFullYear();
  return (day: number) =>
    day === today
      ? T("Today", "今日")
      : day === yesterday.getTime()
        ? T("Yesterday", "昨日")
        : (new Date(day).getFullYear() === year ? short : full).format(day);
}

const RecordingRow = memo(function RecordingRow({
  m,
  wide,
  selected,
  selecting,
  toggle,
  dragging,
}: {
  m: MeetingListItem;
  wide: boolean;
  selected: boolean;
  selecting: boolean;
  toggle: (id: string) => void;
  dragging?: MeetingListItem[];
}) {
  const { person, folders } = useApp(),
    path = folderPath(folders ?? [], m.folderId),
    creator = person(m.ownerId);
  const pick = () => toggle(m.id);
  const project = path[0],
    name = project?.name ?? noProject(),
    location = path.map((f) => f.name).join(" / ");
  const status = m.bot ? botPhase(m.bot) : stateName(m.status);
  const date = new Date(m.createdAt),
    duration = length(m.duration);
  const time = (
    <time title={when(m.createdAt)} dateTime={date.toISOString()}>
      {asTime(date)}
    </time>
  );
  const label = T(`Select ${m.name}`, `${m.name} を選択`);
  const content = (
    <>
      {wide && <RecordingIcon type={m.contentType} />}
      <span className="record-details">
        <span className="record-title">
          <b>{m.name}</b>
          {m.starred && (
            <Solar icon={star} width={14} className="record-star" aria-label={T("Starred", "スター付き")} />
          )}
          {m.everyone === 0 && <Private />}
          {m.isPublic && !status && <SharedTag />}
          {status && (
            <span className={`pill ${m.status}`} title={status}>
              {status}
            </span>
          )}
        </span>
        {!wide && (
          <span className="record-meta">
            {time}
            {m.duration !== null && <span>{duration}</span>}
            <span>{name}</span>
          </span>
        )}
      </span>
      {wide && (
        <>
          <span className="record-project" title={location || name}>
            <i data-color={project && project.id.charCodeAt(project.id.length - 1) % 5} />
            {name}
          </span>
          <span className="record-duration">{duration}</span>
          {time}
        </>
      )}
    </>
  );
  return (
    <li
      className={"record-row" + (selected ? " selected" : "")}
      draggable={wide && m.level === 2}
      onDragStart={(event) => {
        const items = dragging ?? [m];
        if (items.some((x) => x.level !== 2)) {
          event.preventDefault();
          return;
        }
        drag({
          meetings: items.map((x) => x.id),
          from: items.map((x) => x.folderId),
          hidden: items.some((x) => x.everyone === 0),
        })(event);
      }}
    >
      <span className="tick">
        <Checkbox label={label} on={selected} onChange={pick} />
        {!wide && !selecting && <RecordingIcon type={m.contentType} />}
      </span>
      {selecting ? (
        <button type="button" className="record-link" tabIndex={-1} aria-pressed={selected} onClick={pick}>
          {content}
        </button>
      ) : (
        <Link
          className="record-link"
          to={`/m/${m.id}`}
          title={[m.name, creator?.name].filter(Boolean).join(" · ")}
        >
          {content}
        </Link>
      )}
      <MeetingMenu m={m} includeStar />
    </li>
  );
});

function Places({ items }: { items: Folder[] }) {
  const actions = useActions();
  return (
    <ul className="home-places">
      {items.map((f) => (
        <li key={f.id}>
          <Link to={`/folders/${f.id}`} title={f.name}>
            <PlaceIcon project={f.root} />
            <span>{f.name}</span>
            {f.everyone === 0 && <Private />}
          </Link>
          <Menu items={folderItems(f, actions)} label={f.name}>
            <IconButton icon="more" label={T(`More for ${f.name}`, `${f.name} のメニュー`)} />
          </Menu>
        </li>
      ))}
    </ul>
  );
}

export function Home() {
  useTitle("");
  const { folders, session } = useApp(),
    all = folders ?? [],
    projects = projectsFirst(all);
  const [view, setView] = useState<View>("recent"),
    [project, setProject] = useState(""),
    [only, setOnly] = useState<Media>("all"),
    [oldest, setOldest] = useState(false),
    [picked, setPicked] = useState(new Set<string>()),
    [explicit, setExplicit] = useState(false);
  const wide = useWide(),
    dayLabel = useDayLabels(),
    v = views();
  const current = projects.find((p) => p.id === project);
  const { list, problem, retry } = useMeetings({
    view,
    project: project === "none" ? null : project || undefined,
  });
  const scroller = useRef<HTMLDivElement>(null);
  useListWheel(scroller);
  const places =
    only === "all"
      ? foldersIn(view, all, session.me?.id).filter(
          (f) => !project || folderPath(all, f.id)[0]?.id === project,
        )
      : [];
  const shown = (list ?? []).filter((m) => only === "all" || kind(m.contentType) === only);
  if (oldest) shown.reverse();
  const chosen = shown.filter((m) => picked.has(m.id)),
    selecting = chosen.length > 0 || (!wide && explicit && shown.length > 0);
  const clear = () => {
    setExplicit(false);
    setPicked(new Set());
  };
  useEscape(selecting, clear);
  useLayoutEffect(() => {
    if (explicit || picked.size) clear();
    scroller.current?.scrollTo(0, 0);
  }, [view, project, only]);
  useEffect(() => {
    if (folders && project && project !== "none" && !current) setProject("");
  }, [folders, current, project]);
  useEffect(() => {
    if (!wide) setOnly("all");
    else setExplicit(false);
  }, [wide]);
  const changeSort = () => {
    setOldest(!oldest);
    scroller.current?.scrollTo(0, 0);
  };
  const sortLabel = oldest ? T("Newest first", "新しい順") : T("Oldest first", "古い順");
  const toggle = useCallback(
    (id: string) =>
      setPicked((prev) => {
        const items = new Set(prev);
        if (items.has(id)) items.delete(id);
        else items.add(id);
        return items;
      }),
    [],
  );
  const selectAll = (
    <span className="tick">
      <Checkbox
        label={T("Select all", "すべて選択")}
        disabled={!shown.length}
        on={!!shown.length && chosen.length === shown.length}
        some={chosen.length > 0 && chosen.length < shown.length}
        onChange={(on) => setPicked(new Set(on ? shown.map((m) => m.id) : []))}
      />
    </span>
  );
  const types = {
    all: T("Recording", "録音"),
    audio: T("Audio", "音声"),
    video: T("Video", "動画"),
    text: T("Text", "テキスト"),
  };
  const grouped = new Map<number, MeetingListItem[]>();
  for (const m of shown) {
    const day = dayStart(m.createdAt);
    if (!grouped.has(day)) grouped.set(day, []);
    grouped.get(day)!.push(m);
  }
  const filtered = !!project || only !== "all";
  return (
    <div className={"card home" + (selecting ? " selecting" : "")}>
      <h1>{T("Recordings", "録音一覧")}</h1>
      <div className="home-actions">
        {selecting ? (
          <SelectionActions chosen={chosen} clear={clear}>
            {!wide && selectAll}
          </SelectionActions>
        ) : (
          <RecordingControls folder={current?.level === 2 ? current.id : null} />
        )}
      </div>
      <ProjectFilter projects={projects} value={project} change={setProject} allowUnassigned />
      <div className="home-tabs" role="group" aria-label={T("Recording lists", "録音リスト")}>
        {(["recent", "starred", "mine", "shared"] as const).map((k) =>
          v[k].personal && !session.accounts ? null : (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}>
              {!wide && k === "mine"
                ? T("Mine", "自分")
                : !wide && k === "shared"
                  ? T("Shared", "共有")
                  : v[k].name}
            </button>
          ),
        )}
        {!wide && (
          <button
            className="record-sort"
            type="button"
            onClick={changeSort}
            title={sortLabel}
            aria-label={sortLabel}
          >
            <Solar icon={oldest ? sortUp : sortDown} width={20} />
          </button>
        )}
      </div>
      {wide && (
        <div className="home-columns">
          {selectAll}
          <label>
            {types[only]}
            <Solar icon={chevron} width={13} />
            <select
              value={only}
              aria-label={T("Recording type", "録音の種類")}
              onChange={(e) => setOnly(e.currentTarget.value as Media)}
            >
              {Object.entries(types).map(([k, label]) => (
                <option value={k} key={k}>
                  {k === "all" ? T("All types", "すべての種類") : label}
                </option>
              ))}
            </select>
          </label>
          <span>{T("Project", "プロジェクト")}</span>
          <span>{T("Duration", "長さ")}</span>
          <button
            type="button"
            className="record-sort"
            onClick={changeSort}
            title={sortLabel}
            aria-label={T("Time", "時刻") + " · " + sortLabel}
          >
            {T("Time", "時刻")} <Solar icon={arrow} width={14} rotate={oldest ? 2 : 0} />
          </button>
        </div>
      )}
      <div className="home-main" ref={scroller}>
        <div>
          <Rescued />
          {problem && <Failed text={problem} retry={retry} />}
          {!problem && !list && <Loading />}
          {places.length > 0 && <Places items={places} />}
          {list && !shown.length && !places.length && (
            <Empty
              art={view === "recent" ? "wave" : v[view].icon}
              title={filtered ? T("No matching recordings", "条件に合う録音がありません") : v[view].empty}
            >
              {filtered ? (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    setOnly("all");
                    setProject("");
                  }}
                >
                  {T("Clear filters", "絞り込みを解除")}
                </button>
              ) : (
                v[view].hint
              )}
            </Empty>
          )}
          {[...grouped].map(([day, rows], index) => (
            <section key={day} className="record-day" aria-labelledby={`day-${day}`}>
              <div className="day-heading">
                <h2 id={`day-${day}`}>{dayLabel(day)}</h2>
                {!wide && index === 0 && (
                  <button type="button" onClick={selecting ? clear : () => setExplicit(true)}>
                    {selecting ? T("Done", "完了") : T("Select", "選択")}
                  </button>
                )}
              </div>
              <ul>
                {rows.map((m) => (
                  <RecordingRow
                    key={m.id}
                    m={m}
                    wide={wide}
                    selected={picked.has(m.id)}
                    selecting={selecting}
                    toggle={toggle}
                    dragging={picked.has(m.id) ? chosen : undefined}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
      <Overview />
    </div>
  );
}

/** Keep the calendar mounted so that meeting reminders still run with this panel closed. */
function Overview() {
  const { version } = useApp(),
    [usage, setUsage] = useState<Usage | null>(null);
  useEffect(() => {
    let stale = false;
    reportsApi.usage().then(
      (u) => {
        if (!stale) setUsage(u);
      },
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [version]);
  return (
    <aside id="home-overview" popover="auto" aria-label={T("Workspace overview", "ワークスペースの概要")}>
      <section className="usage">
        <h2>{T("Workspace usage", "ワークスペースの利用状況")}</h2>
        <dl>
          <div>
            <dt>{T("Transcribed", "文字起こし")}</dt>
            <dd>{usage ? length(usage.seconds) : "--"}</dd>
          </div>
          <div>
            <dt>{T("Records", "記録")}</dt>
            <dd>{usage?.meetings ?? "--"}</dd>
          </div>
          <div>
            <dt>{T("Storage used", "使用容量")}</dt>
            <dd>{usage ? size(usage.bytes) : "--"}</dd>
          </div>
        </dl>
      </section>
      <TodaysEvents />
      <RecorderPromo placement="sidebar" />
    </aside>
  );
}
