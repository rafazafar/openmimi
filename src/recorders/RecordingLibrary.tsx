import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { RecordedMeeting } from "../../shared/recorders/connections";
import type { Provider } from "../../shared/recorders/types";
import { T } from "../prefs";
import { ProjectPicker } from "../ProjectPicker";
import type { Destinations } from "../projectChoices";
import { useApp } from "../store";
import { Checkbox, Icon, Link } from "../ui";
import { Device } from "./icons";
import { RecordingRow, type RecordingDetails } from "./RecordingRow";

type Filter = "all" | "new" | "imported";
type Heading = {
  provider: Provider;
  recorder: string;
  backLabel?: string;
  children?: ReactNode;
  refreshing: boolean;
  refresh(): void;
  close(): void;
};
export type LibraryProgress = {
  key: string;
  stage: string;
  label: string;
  number: number;
  total: number;
  fraction?: number;
  stopLabel?: string;
};
export type LibraryFailure = {
  key: string;
  message: string;
  pending?: boolean;
  retry?: { icon: ReactNode; label: string };
};
export type LibraryFeedback = { message: string; problem?: boolean; id?: string };
type LibraryProps<File> = Heading & {
  items: File[];
  history?: ReadonlyMap<string, RecordedMeeting>;
  projects: Destinations;
  defaultProject: string;
  disabled: boolean;
  error: string;
  className?: string;
  description?: ReactNode;
  emptyLabel?: string;
  more?(): void;
  fileKey(file: File): string;
  blocked?(file: File): string | undefined;
  describe(file: File): RecordingDetails;
  column: string;
  total(files: File[]): string;
  preselectSingle?: boolean;
  onImport(files: File[], project: (file: File) => string, remove: boolean): void;
  restored(key: string, meeting: RecordedMeeting): void;
  progress?: LibraryProgress;
  failure?: LibraryFailure;
  feedback?: LibraryFeedback;
  dismiss(): void;
  clear(): void;
  cancel(): void;
  stopping: boolean;
  cleanup?: {
    option(on: boolean, disabled: boolean, toggle: () => void): ReactNode;
    action(files: File[], disabled: boolean): ReactNode;
    notice: string;
  };
};

export function LibraryHeader({
  recorder,
  provider,
  backLabel = T("Back to recorders", "レコーダー一覧に戻る"),
  children,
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

  return (
    <header className="library-header">
      <button
        className="icon-button"
        aria-label={backLabel}
        title={backLabel}
        onClick={close}
        disabled={busy}
      >
        <Icon n="left" size={20} />
      </button>
      <Device provider={provider} />
      <h2 ref={heading} tabIndex={-1}>
        {recorder}
      </h2>
      {children}
      <button
        type="button"
        className="library-refresh"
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

/** Only the adapter knows how to transfer a file or verify a deletion. */
export function RecordingLibrary<File>(props: LibraryProps<File>) {
  const {
    items,
    history,
    projects,
    defaultProject,
    refreshing,
    disabled,
    error,
    fileKey,
    progress,
    failure,
    feedback,
    dismiss,
    clear,
    cancel,
    stopping,
  } = props;
  const { session, restoreMeetings } = useApp();
  const [restoring, setRestoring] = useState<string>();
  const [filter, show] = useState<Filter>("all");
  const [marked, mark] = useState(new Set<string>());
  const [automatic, setAutomatic] = useState(false);
  const [limit, setLimit] = useState(50);
  const [assignments, assign] = useState(new Map<string, string>());
  const project = (file: File) => assignments.get(fileKey(file)) ?? defaultProject;
  const valid = (file: File) => !props.blocked?.(file);
  const imported = items.filter((f) => history?.has(fileKey(f)));
  const fresh = history ? items.filter((f) => valid(f) && !history.has(fileKey(f))) : [];
  const [selected, select] = useState(
    () => new Set(props.preselectSingle && fresh.length === 1 ? fresh.map(fileKey) : []),
  );
  // A file can be imported by another tab or by auto-sync while this list is open.
  useLayoutEffect(() => {
    if (!history) return;
    const available = new Set(items.map(fileKey));
    const prune = (keys: Set<string>, saved: boolean) => {
      const next = new Set([...keys].filter((key) => available.has(key) && history.has(key) === saved));
      return next.size === keys.size ? keys : next;
    };
    select((keys) => prune(keys, false));
    mark((keys) => prune(keys, true));
  }, [items, history, fileKey]);
  const busy = !!progress || refreshing || !!restoring;
  const pending = !!failure?.pending;
  const locked = !!progress || pending || !!restoring;
  async function restore(key: string, id: string, folderId: string | null) {
    if (busy) return;
    setRestoring(id);
    try {
      if (await restoreMeetings([id])) props.restored(key, { id, folderId });
    } finally {
      setRestoring(undefined);
    }
  }
  const removable = props.cleanup
    ? imported.filter((f) => valid(f) && !history?.get(fileKey(f))?.inTrash)
    : [];
  const cleanup = filter === "imported";
  const candidates = cleanup ? removable : fresh;
  const selection = cleanup ? marked : selected;
  const checked = candidates.filter((f) => selection.has(fileKey(f)));
  const count = checked.length;
  const total = props.total(checked);
  const all = count > 0 && count === candidates.length;
  const shown = filter === "new" ? fresh : filter === "imported" ? imported : items;
  const missing = !cleanup && checked.some((f) => project(f) && !projects.has(project(f)));
  const master = all ? T("Deselect all", "すべて解除") : T("Select all", "すべて選択");
  const tabs: [Filter, string, number][] = [
    ["all", T("All", "すべて"), items.length],
    ["new", T("New", "未取り込み"), fresh.length],
    ["imported", T("Imported", "取り込み済み"), imported.length],
  ];
  const available = props.total(removable);
  const selectedMessage =
    cleanup && !count
      ? T(`Free up to ${available}`, `最大 ${available} を削除可能`)
      : T(`${count} selected`, `${count} 件選択中`);
  const retry = failure && checked.some((f) => fileKey(f) === failure.key);

  const retryAction = retry ? failure.retry : undefined;
  const stage = progress?.label;
  const privateByDefault = session.workspace?.newRecords === "private" && session.accounts;
  const someAssigned = checked.some((f) => !!project(f));
  function setProject(files: File[], id: string) {
    const next = new Map(assignments);
    for (const file of files) next.set(fileKey(file), id);
    assign(next);
  }
  function toggle(f: File, on: boolean) {
    const key = fileKey(f);
    const next = new Set(selection);
    if (on) next.add(key);
    else {
      next.delete(key);
      if (failure?.key === key) clear();
    }
    if (cleanup) mark(next);
    else {
      if (!next.size) setAutomatic(false);
      select(next);
    }
  }
  function run() {
    if (!count || missing || busy || disabled || cleanup) return;
    if (retry)
      checked.sort((a, b) => Number(fileKey(b) === failure.key) - Number(fileKey(a) === failure.key));
    setAutomatic(false);
    props.onImport(checked, project, !!props.cleanup && automatic);
  }
  return (
    <div
      className={"recorder-library " + (props.className ?? "")}
      data-phase={progress?.stage ?? (pending ? "retry" : refreshing ? "refreshing" : "select")}
      onKeyDown={(e) => {
        if (
          !e.defaultPrevented &&
          e.key === "Escape" &&
          !(e.target instanceof HTMLSelectElement) &&
          !locked
        ) {
          e.stopPropagation();
          props.close();
        }
      }}
    >
      <LibraryHeader
        {...props}
        busy={locked}
        refresh={() => {
          dismiss();
          setAutomatic(false);
          mark(new Set());
          props.refresh();
        }}
      />
      {props.description}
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
          className="library-tabs"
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
                if (id !== filter) {
                  setAutomatic(false);
                  mark(new Set(id === "imported" && removable.length === 1 ? removable.map(fileKey) : []));
                }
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
        <div className="library-table">
          <div className="library-grid library-columns">
            {candidates.length ? (
              <label>
                <Checkbox
                  label={master}
                  on={all}
                  some={!!count && !all}
                  disabled={busy || pending}
                  onChange={(on) => {
                    const next = new Set(on ? candidates.map(fileKey) : []);
                    if (cleanup) mark(next);
                    else {
                      select(next);
                      if (!on) {
                        clear();
                        setAutomatic(false);
                      }
                    }
                  }}
                />
                {master}
              </label>
            ) : (
              <span>{T("Recording", "録音")}</span>
            )}
            <span className="library-size">{props.column}</span>
            <span>{T("Status", "状態")}</span>
            <span className="library-destination">{T("Project", "プロジェクト")}</span>
          </div>
          <ul aria-label={T("Recordings", "録音一覧")}>
            {shown.slice(0, limit).map((file) => {
              const key = fileKey(file);
              const done = history?.get(key);
              const canRemove = cleanup && !!props.cleanup && !!done && !done.inTrash && valid(file);
              const on = selection.has(key) && (canRemove || !done) && valid(file) && !!history;
              const failed = failure?.key === key;
              return (
                <RecordingRow
                  key={key}
                  details={props.describe(file)}
                  done={done}
                  projects={projects}
                  project={project(file)}
                  canRemove={canRemove}
                  on={on}
                  busy={busy}
                  disabled={busy || disabled}
                  blocked={props.blocked?.(file) ?? (!history ? T("Unknown", "不明") : undefined)}
                  active={progress?.key === key ? stage : undefined}
                  failed={failed}
                  pending={pending && failed}
                  queued={!!progress && on}
                  restoring={!!restoring && restoring === done?.id}
                  toggle={(on) => toggle(file, on)}
                  setProject={(id) => setProject([file], id)}
                  restore={(meeting) => void restore(key, meeting.id, meeting.folderId)}
                />
              );
            })}
          </ul>
          {limit < shown.length && (
            <button className="link library-more" onClick={() => setLimit(limit + 50)}>
              {T("Show more", "さらに表示")}
            </button>
          )}
        </div>
      ) : error && !items.length ? null : (
        <p className="library-empty" role="status">
          {!items.length
            ? (props.emptyLabel ?? T("No recordings found.", "録音がありません。"))
            : filter === "new"
              ? T("No new recordings.", "未取り込みの録音はありません。")
              : T("No imported recordings yet.", "取り込み済みの録音はありません。")}
        </p>
      )}
      {props.more && limit >= shown.length && (
        <button
          type="button"
          className="link library-more"
          disabled={busy || pending}
          onClick={() => {
            setLimit(limit + 50);
            props.more?.();
          }}
        >
          {refreshing ? T("Loading…", "読み込み中…") : T("Load more recordings", "さらに録音を読み込む")}
        </button>
      )}
      {!progress && feedback && (
        <div
          className={"library-feedback" + (feedback.problem ? " problem" : "")}
          role={feedback.problem ? "alert" : "status"}
        >
          {!feedback.problem && <Icon n="check" size={16} />}
          <span>{feedback.message}</span>
          {feedback.id && (
            <Link className="link" to={"/m/" + feedback.id}>
              {T("Open meeting", "記録を開く")}
            </Link>
          )}
          <button className="icon-button" type="button" aria-label={T("Dismiss", "閉じる")} onClick={dismiss}>
            <Icon n="x" size={15} />
          </button>
        </div>
      )}
      {(progress || candidates.length > 0) && (
        <footer className="library-actions">
          {failure && retry && (
            <div role="alert" className="library-failure">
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
              <div className="library-transfer">
                <span role="status">
                  {T(
                    `${progress.number} of ${progress.total}`,
                    `${progress.total} 件中 ${progress.number} 件目`,
                  )}{" "}
                  · {stage}{" "}
                  {progress.fraction === undefined ? "…" : Math.floor(progress.fraction * 100) + "%"}
                </span>
                <progress value={progress.fraction} max={1} aria-label={progress.label} />
              </div>
              {progress.stopLabel && (
                <button type="button" className="button" onClick={cancel} disabled={stopping}>
                  {stopping ? T("Stopping…", "停止中…") : progress.stopLabel}
                </button>
              )}
            </>
          ) : (
            <>
              <div className="library-selection" aria-live="polite">
                <b>{selectedMessage}</b>
                {count > 0 && total && <small>{total}</small>}
              </div>
              {!cleanup && count > 1 && (
                <ProjectPicker
                  compact
                  projects={projects}
                  label={T("Assign project to selected recordings", "選択した録音の保存先")}
                  disabled={busy}
                  onChange={(id) => setProject(checked, id)}
                />
              )}
              {!cleanup &&
                props.cleanup?.option(automatic, busy || disabled || !count, () => setAutomatic(!automatic))}
              {cleanup ? (
                props.cleanup?.action(checked, busy || disabled)
              ) : (
                <button
                  type="button"
                  className="button primary"
                  onClick={run}
                  disabled={!count || busy || disabled || missing}
                >
                  {retryAction?.icon ?? <Icon n="download" size={17} />}
                  {automatic && props.cleanup
                    ? T("Import & delete", "取り込んで削除")
                    : retryAction
                      ? retryAction.label
                      : retry
                        ? T("Retry import", "取り込みを再試行")
                        : count > 1
                          ? T(`Import ${count} recordings`, `${count} 件を取り込む`)
                          : T("Import recording", "録音を取り込む")}
                </button>
              )}
            </>
          )}
        </footer>
      )}
      {!progress && filter !== "imported" && fresh.length > 0 && (
        <small className="library-notice">
          {automatic && props.cleanup && <b>{props.cleanup.notice} </b>}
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
