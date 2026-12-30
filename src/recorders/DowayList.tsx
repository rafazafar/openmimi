import { useLayoutEffect, useRef, useState } from "react";
import type { DowayInfo } from "../../shared/recorders/providers/doway/adapter";
import { DOWAY, type DowayFile } from "../../shared/recorders/protocols/doway";
import { T } from "../prefs";
import { useApp } from "../store";
import { Checkbox, Icon, Link } from "../ui";
import { bytesLabel } from "./dowayMessages";
import { fileKey, type Imported } from "./dowaySource";
import { Device } from "./icons";
import { type Transfer, useDowayQueue } from "./useDowayQueue";

type Heading = {
  recorder: string;
  info: DowayInfo;
  refreshing: boolean;
  refresh(): void;
  close(): void;
};
type Projects = (readonly [string, string])[];
type Props = Heading &
  Transfer & {
    items: DowayFile[];
    history?: Imported;
    error: string;
    projects: Projects;
    defaultProject: string;
    disabled: boolean;
  };
type Filter = "all" | "new" | "imported";

export function BluetoothIcon() {
  return (
    <svg
      className="icon"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="m5.5 6 12 12-5.5 4V2l5.5 4-12 12" />
    </svg>
  );
}

export function RecorderHeader({
  recorder,
  info,
  refreshing,
  refresh,
  close,
  busy,
}: Heading & { busy: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest("main > .recorders")?.scrollTo(0, 0);
  }, []);
  const battery = info.battery;
  return (
    <header className="doway-header">
      <button
        className="icon-button"
        aria-label={T("Back to recorders", "レコーダー一覧に戻る")}
        title={T("Back to recorders", "レコーダー一覧に戻る")}
        onClick={close}
        disabled={busy}
      >
        <Icon n="left" size={20} />
      </button>
      <Device provider="doway" />
      <h2 ref={heading} tabIndex={-1}>
        {recorder}
      </h2>
      <span className="doway-battery">
        {battery !== undefined && (
          <>
            <span className="sr">{T("Battery", "電池残量")} </span>
            <svg width="24" height="14" viewBox="0 0 24 14" aria-hidden="true">
              <rect
                x="1"
                y="1"
                width="19.5"
                height="12"
                rx="3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
              />
              <rect x="22" y="5" width="1.5" height="4" rx=".7" fill="currentColor" />
              <rect
                x="3"
                y="3"
                width={(15.5 * battery) / 100}
                height="8"
                rx="1.4"
                fill={battery <= 15 ? "var(--red)" : "var(--green)"}
              />
            </svg>
            {battery}%
          </>
        )}
      </span>
      <button
        type="button"
        className="doway-refresh"
        disabled={busy || refreshing}
        aria-label={T("Refresh recordings", "録音一覧を更新")}
        title={T("Refresh recordings", "録音一覧を更新")}
        onClick={refresh}
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 5v5h-5M4 19v-5h5M20 10a8.2 8.2 0 0 0-14.7-3M4 14a8.2 8.2 0 0 0 14.7 3" />
        </svg>
        <span>{T("Refresh", "更新")}</span>
      </button>
    </header>
  );
}

function ProjectField({
  projects,
  label,
  value,
  disabled,
  change,
}: {
  projects: Projects;
  label: string;
  value?: string;
  disabled: boolean;
  change(id: string): void;
}) {
  const missing = value && !projects.some(([id]) => id === value);
  const unassigned = T("Unassigned", "未分類");
  const title =
    value === undefined
      ? T("Assign project", "一括で割り当て")
      : value
        ? projects.find(([id]) => id === value)?.[1]
        : unassigned;
  return (
    <span className={"doway-project" + (missing ? " missing" : "")} title={title}>
      <Icon n={value === undefined ? "folderMove" : "folder"} size={17} />
      <select
        aria-label={label}
        value={value ?? "*"}
        onChange={(e) => change(e.target.value)}
        disabled={disabled}
      >
        {value === undefined && (
          <option value="*" disabled>
            {title}
          </option>
        )}
        {missing && (
          <option value={value} disabled>
            {T("Choose a project", "プロジェクトを選択")}
          </option>
        )}
        <option value="">{unassigned}</option>
        {projects.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <Icon n="down" size={14} />
    </span>
  );
}
function valid(f: DowayFile) {
  return f.size > 0 && f.size <= DOWAY.limit;
}
function timeOf(f: DowayFile) {
  return f.externalId.slice(8).replace(/(..)(..)(..)/, "$1:$2:$3");
}
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const day = (file: DowayFile) =>
  T(dateFormat.format(file.createdAt), file.externalId.slice(0, 8).replace(/(....)(..)(..)/, "$1/$2/$3"));

function fileStatus(
  file: DowayFile,
  known: boolean,
  active: string | undefined,
  failed: boolean,
  queued: boolean,
) {
  if (!file.size) return T("Not ready", "準備中");
  if (file.size > DOWAY.limit) return T("Over 256 MiB", "256 MiB 超");
  if (!known) return T("Unknown", "不明");
  if (active) return active;
  if (failed) return T("Failed", "失敗");
  return queued ? T("Queued", "待機中") : T("New", "未取り込み");
}

export function DowayList(props: Props) {
  const { history, items, projects, defaultProject, refreshing, disabled, error } = props;
  const { session, restoreMeetings } = useApp();
  const [restoring, setRestoring] = useState<string>();
  const [filter, show] = useState<Filter>("all");
  const [limit, setLimit] = useState(50);
  const [assignments, assign] = useState<Record<string, string>>({});
  const project = (file: DowayFile) => assignments[fileKey(file)] ?? defaultProject;
  const [selected, select] = useState(() => {
    const ready = history ? items.filter((f) => valid(f) && !history.has(fileKey(f))) : [];
    return new Set(ready.length === 1 ? ready.map(fileKey) : []);
  });
  const {
    start,
    progress,
    failure,
    locked: queueLocked,
    clear,
    cancel,
    stopping,
  } = useDowayQueue({
    ...props,
    imported(key, id, target, existing) {
      props.imported(key, id, target, existing);
      select((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    },
  });
  const busy = !!progress || refreshing || !!restoring;
  const locked = queueLocked || !!restoring;
  async function restore(key: string, id: string, folderId: string | null) {
    if (busy) return;
    setRestoring(id);
    try {
      if (await restoreMeetings([id])) props.imported(key, id, folderId ?? "", false);
    } finally {
      setRestoring(undefined);
    }
  }
  const imported = items.filter((f) => history?.has(fileKey(f)));
  const fresh = history ? items.filter((f) => valid(f) && !history.has(fileKey(f))) : [];
  const checked = fresh.filter((f) => selected.has(fileKey(f)));
  const count = checked.length;
  const bytes = checked.reduce((sum, f) => sum + f.size, 0);
  const all = count > 0 && count === fresh.length;
  const shown = filter === "new" ? fresh : filter === "imported" ? imported : items;
  const titles = new Map(projects);
  const missing = checked.some((f) => project(f) && !titles.has(project(f)));
  const assignable = projects.length > 0 || !!defaultProject || Object.values(assignments).some(Boolean);
  const master = all ? T("Deselect all", "すべて解除") : T("Select all", "すべて選択");
  const tabs: [Filter, string, number][] = [
    ["all", T("All", "すべて"), items.length],
    ["new", T("New", "未取り込み"), fresh.length],
    ["imported", T("Imported", "取り込み済み"), imported.length],
  ];
  const selectedMessage = T(`${count} selected`, `${count} 件選択中`);
  const retry = failure && checked.some((f) => fileKey(f) === failure.key);
  const reconnect = retry && failure.reconnect;
  const pending = !!failure?.record;
  const percent = Math.floor((progress?.fraction ?? 0) * 100);
  const stage =
    progress?.stage === "saving"
      ? T("Saving", "保存中")
      : progress?.retries
        ? progress.fraction
          ? T("Resuming", "再開中")
          : T("Reconnecting", "再接続中")
        : T("Downloading", "受信中");
  const privateByDefault = session.workspace?.newRecords === "private" && session.accounts;
  const someAssigned = checked.some((f) => !!project(f));
  function setProject(files: DowayFile[], id: string) {
    assign({ ...assignments, ...Object.fromEntries(files.map((f) => [fileKey(f), id])) });
  }
  function toggle(f: DowayFile, on: boolean) {
    const key = fileKey(f);
    const next = new Set(selected);
    if (on) next.add(key);
    else {
      next.delete(key);
      if (failure?.key === key) clear();
    }
    select(next);
  }
  function run() {
    if (!count || missing || busy || disabled) return;
    if (retry)
      checked.sort((a, b) => Number(fileKey(b) === failure.key) - Number(fileKey(a) === failure.key));
    void start(checked, project);
  }
  return (
    <div
      className="doway doway-library"
      data-phase={progress?.stage ?? (pending ? "retry" : refreshing ? "refreshing" : "select")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !(e.target instanceof HTMLSelectElement) && !locked) {
          e.stopPropagation();
          props.close();
        }
      }}
    >
      <RecorderHeader {...props} busy={locked} />
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
      {!history && (
        <p className="problem" role="alert">
          {T(
            "Couldn’t check past imports. Refresh the list to try again.",
            "取り込み履歴を確認できません。一覧を更新してください。",
          )}
        </p>
      )}
      {history && items.length > 0 && (
        <div
          className="doway-tabs"
          aria-live="polite"
          role="group"
          aria-label={T("Filter recordings", "録音を絞り込む")}
        >
          {tabs.map(([id, label, n]) => (
            <button
              key={id}
              aria-pressed={filter === id}
              disabled={busy || pending}
              onClick={() => {
                show(id);
                setLimit(50);
              }}
            >
              {label}
              <span>{n}</span>
            </button>
          ))}
        </div>
      )}
      {shown.length ? (
        <div
          className={
            "doway-table" +
            (assignable || imported.some((f) => history?.get(fileKey(f))?.folderId) ? "" : " no-projects")
          }
        >
          <div className="doway-grid doway-columns">
            {filter !== "imported" && fresh.length ? (
              <label>
                <Checkbox
                  label={master}
                  on={all}
                  some={!!count && !all}
                  disabled={busy || pending}
                  onChange={(on) => {
                    select(new Set(on ? fresh.map(fileKey) : []));
                    if (!on) clear();
                  }}
                />
                {master}
              </label>
            ) : (
              <span>{T("Recording", "録音")}</span>
            )}
            <span className="doway-size">{T("Size", "サイズ")}</span>
            <span>{T("Status", "状態")}</span>
            <span className="doway-destination">{T("Project", "プロジェクト")}</span>
          </div>
          <ul aria-label={T("Recordings", "録音一覧")}>
            {shown.slice(0, limit).map((file) => {
              const key = fileKey(file);
              const done = history?.get(key);
              const on = selected.has(key) && !done && valid(file) && !!history;
              const title = day(file) + " " + timeOf(file);
              const current = progress?.key === key;
              const blocked = !valid(file) || !history;
              const state = fileStatus(
                file,
                !!history,
                current ? stage : undefined,
                failure?.key === key,
                !!progress && on,
              );
              const date = (
                <span className="doway-date">
                  <b>{timeOf(file)}</b>
                  <span>{day(file)}</span>
                </span>
              );
              const saved = done?.folderId
                ? (titles.get(done.folderId) ?? T("Project", "プロジェクト"))
                : T("Unassigned", "未分類");
              const open = T("Open meeting", "記録を開く") + " · " + title;
              return (
                <li
                  key={key}
                  className="doway-grid doway-row"
                  data-checked={on}
                  data-imported={!!done}
                  data-active={current}
                >
                  {done?.inTrash ? (
                    <span className="doway-name doway-trash">
                      <Icon n="trash" size={18} />
                      {date}
                    </span>
                  ) : done ? (
                    <Link to={"/m/" + done.id} className="doway-name" aria-label={open} title={open}>
                      <Icon n="cloudCheck" size={18} />
                      {date}
                    </Link>
                  ) : (
                    <label className="doway-name">
                      <Checkbox
                        label={title}
                        on={on}
                        disabled={busy || blocked || (pending && failure.key === key)}
                        onChange={(on) => toggle(file, on)}
                      />
                      {date}
                    </label>
                  )}
                  <span className="doway-size">{bytesLabel(file.size)}</span>
                  {done?.inTrash ? (
                    <span className="doway-state blocked">
                      {T("In Trash", "ゴミ箱")}
                      <button
                        type="button"
                        className="link"
                        aria-label={T("Restore", "復元") + " · " + title}
                        disabled={busy || disabled}
                        onClick={() => void restore(key, done.id, done.folderId)}
                      >
                        {restoring === done.id ? <i className="spin" /> : T("Restore", "復元")}
                      </button>
                    </span>
                  ) : done ? (
                    <span className="doway-state doway-imported">
                      <Icon n="check" size={15} />
                      {T("Imported", "取り込み済み")}
                    </span>
                  ) : (
                    <span
                      className={
                        "doway-state" + (blocked ? " blocked" : failure?.key === key ? " problem" : "")
                      }
                    >
                      {current ? <i className="spin" /> : <i />}
                      {state}
                    </span>
                  )}
                  <div className="doway-destination">
                    {done ? (
                      <span className="doway-saved" title={saved}>
                        <Icon n="folder" size={17} />
                        <span>{saved}</span>
                      </span>
                    ) : blocked ? (
                      "—"
                    ) : (
                      <ProjectField
                        projects={projects}
                        label={T("Project for ", "保存先 ") + title}
                        value={project(file)}
                        disabled={busy}
                        change={(id) => setProject([file], id)}
                      />
                    )}
                  </div>
                  {done && !done.inTrash && <Icon n="right" size={16} />}
                </li>
              );
            })}
          </ul>
          {limit < shown.length && (
            <button className="link doway-more" onClick={() => setLimit(limit + 50)}>
              {T("Show more", "さらに表示")}
            </button>
          )}
        </div>
      ) : (
        <p className="doway-empty" role="status">
          {!items.length
            ? T("No recordings found.", "録音がありません。")
            : filter === "new"
              ? T("No new recordings.", "未取り込みの録音はありません。")
              : T("No imported recordings yet.", "取り込み済みの録音はありません。")}
        </p>
      )}
      {(progress || (fresh.length > 0 && filter !== "imported")) && (
        <footer className="doway-actions">
          {failure && retry && (
            <div role="alert" className="doway-failure">
              <span className="problem">{failure.message}</span>
              {pending && (
                <button
                  className="link"
                  onClick={() => {
                    const f = items.find((f) => fileKey(f) === failure.key);
                    if (f) toggle(f, false);
                  }}
                >
                  {T("Skip recording", "この録音をスキップ")}
                </button>
              )}
            </div>
          )}
          {progress ? (
            <>
              <div className="doway-transfer">
                <span role="status">
                  {T(
                    `${progress.number} of ${progress.total}`,
                    `${progress.total} 件中 ${progress.number} 件目`,
                  )}{" "}
                  · {stage} {percent}%
                </span>
                <progress value={progress.fraction} max={1} aria-label={stage} />
              </div>
              {(progress.stage !== "saving" || progress.number < progress.total) && (
                <button type="button" className="button" onClick={cancel} disabled={stopping}>
                  {stopping
                    ? T("Stopping…", "停止中…")
                    : progress.stage === "saving"
                      ? T("Stop after this file", "この録音の後で停止")
                      : T("Cancel", "キャンセル")}
                </button>
              )}
            </>
          ) : (
            <>
              <div className="doway-selection" aria-live="polite">
                <b>{selectedMessage}</b>
                {count > 0 && <small>{bytesLabel(bytes)}</small>}
              </div>
              {count > 1 && assignable && (
                <ProjectField
                  projects={projects}
                  label={T("Assign project to selected recordings", "選択した録音の保存先")}
                  disabled={busy}
                  change={(id) => setProject(checked, id)}
                />
              )}
              <button
                type="button"
                className="button primary"
                onClick={run}
                disabled={!count || busy || disabled || missing}
              >
                {reconnect ? <BluetoothIcon /> : <Icon n="download" size={17} />}
                {reconnect
                  ? T("Reconnect & import", "再接続して取り込む")
                  : retry
                    ? T("Retry import", "取り込みを再試行")
                    : count > 1
                      ? T(`Import ${count} recordings`, `${count} 件を取り込む`)
                      : T("Import recording", "録音を取り込む")}
              </button>
            </>
          )}
        </footer>
      )}
      {!progress && filter !== "imported" && fresh.length > 0 && (
        <small className="doway-notice">
          {missing ? (
            <span className="problem">
              {T("Choose an available project.", "保存可能なプロジェクトを選択してください。")}
            </span>
          ) : privateByDefault ? (
            someAssigned ? (
              T("Project members may have access.", "プロジェクトのメンバーが閲覧できる場合があります。")
            ) : (
              T("Private by default.", "初期設定では非公開です。")
            )
          ) : (
            T("Workspace members may have access.", "ワークスペースのメンバーが閲覧できる場合があります。")
          )}{" "}
          {T("Transcription may cost extra.", "文字起こしには料金が発生する場合があります。")}
        </small>
      )}
    </div>
  );
}
