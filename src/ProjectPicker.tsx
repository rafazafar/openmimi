import {
  type CSSProperties,
  type KeyboardEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Icon } from "@iconify/react/offline";
import plus from "@iconify-icons/solar/add-linear";
import down from "@iconify-icons/solar/alt-arrow-down-linear";
import back from "@iconify-icons/solar/arrow-left-linear";
import project from "@iconify-icons/solar/case-round-linear";
import check from "@iconify-icons/solar/check-linear";
import clear from "@iconify-icons/solar/close-circle-bold";
import closeIcon from "@iconify-icons/solar/close-linear";
import folder from "@iconify-icons/solar/folder-linear";
import inbox from "@iconify-icons/solar/inbox-linear";
import lock from "@iconify-icons/solar/lock-keyhole-linear";
import search from "@iconify-icons/solar/magnifier-linear";
import star from "@iconify-icons/solar/star-bold";
import team from "@iconify-icons/solar/users-group-rounded-linear";
import { libraryApi } from "./api/library";
import { message, noProject, T } from "./prefs";
import type { Destination, Destinations } from "./projectChoices";
import { QuickPanel } from "./QuickPanel";
import { useApp } from "./store";

type Props = {
  projects: Destinations;
  /** An empty string means Unassigned. Omit the value for a bulk assignment. */
  value?: string;
  onChange(id: string): void;
  disabled?: boolean;
  label?: string;
  compact?: boolean;
};

const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
const saveTo = () => T("Save to", "保存先");
const newProject = () => T("New project", "新規プロジェクト");
const glyph = (item?: Destination) => (item ? (item.root ? project : folder) : inbox);

export function ProjectPicker({ projects, value, onChange, label = saveTo(), compact, disabled }: Props) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const selected = value ? projects.get(value) : undefined;
  const missing = !!value && !selected;
  const name =
    value === undefined
      ? T("Assign project", "一括で割り当て")
      : missing
        ? T("Choose a project", "プロジェクトを選択")
        : (selected?.path ?? noProject());
  const trigger = (
    <button
      type="button"
      className={"destination-trigger" + (compact ? " compact" : "") + (missing ? " missing" : "")}
      aria-label={label + " · " + name}
      aria-haspopup="dialog"
      aria-expanded={!!anchor}
      title={name}
      value={value}
      disabled={disabled}
      onClick={(e) => setAnchor(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        setAnchor(e.currentTarget);
      }}
    >
      <Icon icon={value === undefined ? folder : glyph(selected)} width={18} />
      <span>
        {selected?.parent ? (
          <>
            <span className="destination-parent">{selected.parent}</span> / <span>{selected.name}</span>
          </>
        ) : (
          name
        )}
      </span>
      <Icon icon={down} width={15} />
    </button>
  );
  return (
    <>
      {compact ? (
        trigger
      ) : (
        <label className="field destination-field">
          <span>{label}</span>
          {trigger}
        </label>
      )}
      {anchor && !disabled && (
        <Picker
          anchor={anchor}
          label={label}
          projects={projects}
          value={value}
          close={() => setAnchor(null)}
          onChange={(key) => {
            onChange(key);
            setAnchor(null);
          }}
        />
      )}
    </>
  );
}

type PanelProps = Props & { anchor: HTMLButtonElement; close(): void; label: string };

function searchDestinations(projects: Destinations, needle: string, unassigned: string) {
  if (!needle) return { results: [undefined, ...projects.values()], exact: false };
  const terms = needle.split(" ");
  const matches = (path: string) => {
    const text = normalize(path);
    return terms.every((term) => text.includes(term));
  };
  const direct: Destination[] = [],
    partial: Destination[] = [];
  for (const f of projects.values()) {
    if (normalize(f.name) === needle) direct.push(f);
    else if (matches(f.path)) partial.push(f);
  }
  // A short search such as "a" must not put Unassigned ahead of a matching project.
  const results: (Destination | undefined)[] = [...direct, ...partial];
  if (needle === normalize(unassigned)) results.unshift(undefined);
  else if (matches(unassigned)) results.push(undefined);
  return { results, exact: direct.some((f) => f.root) };
}

function Picker({ anchor, projects, value, onChange, close, label }: PanelProps) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const restoreSearch = useRef(false);
  const list = useId();
  const needle = normalize(query);
  const unassigned = noProject();
  const { results, exact } = useMemo(
    () => searchDestinations(projects, needle, unassigned),
    [projects, needle, unassigned],
  );
  const index = results.findIndex((f) => (f?.id ?? "") === cursor);
  const active = index < 0 ? 0 : index;
  const activeId = results.length ? list + "-" + active : undefined;
  useLayoutEffect(() => {
    if (creating) return;
    if (restoreSearch.current) {
      input.current?.focus({ preventScroll: true });
      restoreSearch.current = false;
    }
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId, needle, creating]);
  const edit = (text: string) => {
    setQuery(text);
    setCursor(undefined);
  };
  const navigate = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (results.length) onChange(results[active]?.id ?? "");
      else if (needle) setCreating(true);
    } else if (!query && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      setCursor(event.key === "Home" ? "" : (results.at(-1)?.id ?? ""));
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (results.length) setCursor(results[(active + step + results.length) % results.length]?.id ?? "");
    }
  };
  return (
    <QuickPanel
      className="destination-panel"
      anchor={anchor}
      label={creating ? newProject() : label}
      close={() => {
        if (!busy) close();
      }}
    >
      {creating ? (
        <CreateProject
          initial={exact ? "" : query.trim()}
          projects={projects}
          choose={onChange}
          busy={busy}
          setBusy={setBusy}
          back={() => {
            restoreSearch.current = true;
            setCreating(false);
          }}
        />
      ) : (
        <div className="destination-picker">
          <div className="destination-search">
            <button type="button" className="sheet-close" aria-label={T("Close", "閉じる")} onClick={close}>
              <Icon icon={closeIcon} width={20} />
            </button>
            <Icon icon={search} width={19} />
            <input
              ref={input}
              role="combobox"
              aria-controls={list}
              aria-expanded="true"
              aria-autocomplete="list"
              aria-activedescendant={activeId}
              aria-label={T("Search projects and folders", "プロジェクトとフォルダを検索")}
              placeholder={T("Search projects and folders", "プロジェクトとフォルダを検索")}
              autoComplete="off"
              maxLength={100}
              spellCheck={false}
              value={query}
              onChange={(e) => edit(e.currentTarget.value)}
              onKeyDown={navigate}
            />
            {query && (
              <button
                type="button"
                aria-label={T("Clear search", "検索をクリア")}
                onClick={() => {
                  edit("");
                  input.current?.focus();
                }}
              >
                <Icon icon={clear} width={18} />
              </button>
            )}
          </div>
          <div
            className="destination-results"
            style={{ "--rows": Math.min(7, projects.size + 1) } as CSSProperties}
          >
            <div id={list} role="listbox" aria-label={label}>
              {results.map((f, i) => {
                const key = f?.id ?? "";
                const showPath = f?.parentId != null && (!!needle || !projects.has(f.parentId));
                return (
                  <button
                    key={key}
                    id={list + "-" + i}
                    type="button"
                    role="option"
                    aria-selected={key === value}
                    aria-label={showPath ? undefined : f?.path}
                    title={f?.path}
                    data-active={active === i}
                    tabIndex={-1}
                    style={
                      f?.depth && !showPath ? { paddingLeft: 12 + Math.min(4, f.depth) * 17 } : undefined
                    }
                    onClick={() => onChange(key)}
                  >
                    <Icon icon={glyph(f)} width={18} />
                    <span>
                      {f?.name ?? unassigned}
                      {showPath && <small>{f.parent}</small>}
                    </span>
                    {f?.starred && <Icon className="favorite" icon={star} width={14} />}
                    {value === key && <Icon icon={check} width={18} />}
                  </button>
                );
              })}
            </div>
            {!results.length && <p role="status">{T("No matches", "該当する項目はありません")}</p>}
          </div>
          <div className="destination-add">
            <button type="button" onClick={() => setCreating(true)}>
              <Icon icon={plus} width={20} />
              <span>
                {needle && !exact ? T(`Create “${query.trim()}”`, `「${query.trim()}」を作成`) : newProject()}
              </span>
            </button>
          </div>
        </div>
      )}
    </QuickPanel>
  );
}

function CreateProject({
  initial,
  projects,
  choose,
  back: cancel,
  busy,
  setBusy,
}: {
  initial: string;
  projects: Destinations;
  choose(id: string): void;
  back(): void;
  busy: boolean;
  setBusy(value: boolean): void;
}) {
  const { session, loadFolders } = useApp();
  const [name, setName] = useState(initial);
  const [hidden, setHidden] = useState(session.accounts);
  const [error, setError] = useState("");
  const [created, setCreated] = useState("");
  const same = [...projects.values()].find((f) => f.root && normalize(f.name) === normalize(name));
  const submit = async () => {
    if (busy || !name.trim()) return;
    if (!created && same) return choose(same.id);
    setBusy(true);
    setError("");
    let id = created;
    try {
      if (!id) {
        id = (await libraryApi.makeFolder(name.trim(), null, hidden)).id;
        setCreated(id);
      }
      // A failed list refresh must never repeat a successful creation.
      const refreshed = await loadFolders();
      if (refreshed.some((f) => f.id === id && f.level === 2)) return choose(id);
    } catch (e) {
      if (!id) return setError(message(e));
    } finally {
      setBusy(false);
    }
    setError(
      T("Project created. Refresh the list to select it.", "作成しました。一覧を更新して選択してください。"),
    );
  };
  return (
    <form
      className="destination-create"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing && !busy) {
          e.preventDefault();
          cancel();
        }
      }}
    >
      <div className="destination-title">
        <button type="button" aria-label={T("Back", "戻る")} disabled={busy} onClick={cancel}>
          <Icon icon={back} width={19} />
        </button>
        <h2>{newProject()}</h2>
      </div>
      <label className="field">
        <span>{T("Project name", "プロジェクト名")}</span>
        <input
          autoFocus
          required
          maxLength={100}
          value={name}
          disabled={busy || !!created}
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
        />
      </label>
      {same && !created ? (
        <p className="hint">
          {T("You already have a project with this name.", "同じ名前のプロジェクトがあります。")}
        </p>
      ) : session.accounts ? (
        <fieldset className="quick-switch" disabled={busy || !!created}>
          <legend>{T("Who can edit", "編集できるユーザー")}</legend>
          <div>
            {(
              [
                [true, lock, T("Only me", "自分のみ")],
                [false, team, T("Workspace", "全員")],
              ] as const
            ).map(([personal, icon, title]) => (
              <label key={title}>
                <input
                  type="radio"
                  name="project-access"
                  checked={hidden === personal}
                  onChange={() => setHidden(personal)}
                />
                <Icon icon={icon} width={17} />
                {title}
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <p className="hint">
          {T("Everyone in this workspace can edit the project.", "ワークスペースの全員が編集できます。")}
        </p>
      )}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
      <button className="button primary" disabled={busy || !name.trim()}>
        {busy
          ? T("Saving…", "保存中…")
          : created
            ? T("Refresh list", "一覧を更新")
            : same
              ? T("Select existing project", "既存のプロジェクトを選択")
              : T("Create and select", "作成して選択")}
      </button>
    </form>
  );
}
