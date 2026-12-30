import { botPhase } from "./Runners";
import { Confirm } from "./Confirm";
import { lazy, Suspense, type DragEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { type ExportFormat, exportMeeting, EXPORTS } from "../shared/transcript";
import {
  type Folder,
  folderHeight,
  folderPath,
  MAX_FOLDER_DEPTH,
  type Usage,
  type View,
} from "../shared/library";
import { type MeetingListItem } from "../shared/meetings";
import { meetingsApi } from "./api/meetings";
import { libraryApi, type Where } from "./api/library";
import { sharingApi } from "./api/sharing";
import { reportsApi } from "./api/reports";
import { TodaysEvents } from "./Calendar";
import { inOrder, useWays } from "./New";
import { Creator, needsAccounts, ShareDialog } from "./people";
import { noProject, formatName, length, N, size, stateName, T, when, words } from "./prefs";
import { ProjectInfo } from "./Project";
import { RecorderPromo } from "./recorders/RecorderPromo";
import { useApp, useMeetings } from "./store";
import {
  Checkbox,
  Dialog,
  Empty,
  FileIcon,
  go,
  Icon,
  IconButton,
  type IconName,
  Link,
  Menu,
  type MenuItem,
  Off,
  PlaceIcon,
  Select,
  SharedTag,
  Star,
  useMedia,
} from "./ui";

const ProjectKnowledge = lazy(() =>
  import("./ProjectKnowledge").then(({ ProjectKnowledge }) => ({ default: ProjectKnowledge })),
);

/* ---------- dialogs ---------- */
function NameDialog({
  title,
  label,
  action,
  value = "",
  max,
  onSave,
}: {
  title: string;
  label: string;
  action: string;
  value?: string;
  max: number;
  onSave: (name: string) => void;
}) {
  const { show } = useApp(),
    [name, setName] = useState(value),
    ok = name.trim() && name.trim() !== value;
  return (
    <Dialog
      title={title}
      onClose={() => show(null)}
      onSubmit={() => {
        if (ok) {
          show(null);
          onSave(name.trim());
        }
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!ok}>
            {action}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{label}</span>
        <input
          value={name}
          maxLength={max}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
          placeholder={value ? undefined : T("Name the new folder", "新しいフォルダの名前")}
        />
      </label>
    </Dialog>
  );
}
/** Makes a project when there is no place to put it in, or else a folder. */
function FolderDialog({
  parent,
  onSave,
}: {
  parent: string | null;
  onSave: (name: string, hidden: boolean) => void;
}) {
  const { show, session, folders } = useApp(),
    project = parent === null,
    asks = session.accounts && openness(folders ?? [], parent) > 0;
  const [name, setName] = useState(""),
    [who, setWho] = useState<"all" | "me">(project && session.accounts ? "me" : "all"),
    ok = Boolean(name.trim());
  return (
    <Dialog
      title={
        project
          ? T("Create new project", "新しいプロジェクトを作成")
          : T("Create new folder", "新しいフォルダを作成")
      }
      onClose={() => show(null)}
      onSubmit={() => {
        if (ok) {
          show(null);
          onSave(name.trim(), who === "me");
        }
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!ok}>
            {T("Create", "作成")}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{project ? T("Project name", "プロジェクト名") : T("Folder Name", "フォルダ名")}</span>
        <input
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          placeholder={
            project
              ? T("Name the new project", "新しいプロジェクトの名前")
              : T("Name the new folder", "新しいフォルダの名前")
          }
        />
      </label>
      {asks && (
        <label className="field">
          <span>{T("Who can open it", "アクセスできるユーザー")}</span>
          <Select
            value={who}
            options={[
              [
                "me",
                project
                  ? T("Only people I add", "追加したメンバーのみ")
                  : T("Only me and people added to the project", "自分とプロジェクトのメンバーのみ"),
              ],
              ["all", T("Everyone in the workspace", "ワークスペースの全員")],
            ]}
            onChange={setWho}
          />
        </label>
      )}
      {asks && project && who === "me" && (
        <p className="hint">
          {T(
            "Add members after you create it. They can open everything in the project.",
            "作成後にメンバーを追加できます。メンバーはプロジェクト内のすべてにアクセスできます。",
          )}
        </p>
      )}
    </Dialog>
  );
}
/** The most everyone can do in a place, counting the folders above it. */
const openness = (all: Folder[], id: string | null) =>
  Math.min(2, ...folderPath(all, id).map((f) => f.everyone));
/** Where the records are that have no project. It is listed like one, but has no members and nothing to describe. */
const allProjects = () => T("All projects", "すべてのプロジェクト"),
  PROJECTS = "/records",
  ALL = "/records/all",
  UNASSIGNED = "/records/unassigned";
/** The project that something would come under when it moves, unless it is in there already. Its members can open all that is in it. */
const joins = (all: Folder[], from: string | null | undefined, to: string | null | undefined) => {
  const p = to ? folderPath(all, to)[0] : undefined;
  return p && p.id !== (from ? folderPath(all, from)[0]?.id : null) ? p : undefined;
};
const membersOf = (p: Folder) =>
  T(
    `Members of “${p.name}” will be able to open it.`,
    `「${p.name}」のメンバーがアクセスできるようになります。`,
  );
const becomesFolder = () =>
  T(
    "The project becomes a folder there. Its brief, terms and project knowledge are deleted.",
    "移動先ではフォルダになります。プロジェクトの概要、用語、ナレッジは削除されます。",
  );
function MoveDialog({
  title,
  from,
  moving,
  onMove,
}: {
  title: string;
  from: string | null | undefined;
  moving?: string;
  onMove: (to: string | null) => void;
}) {
  const { show, folders, session } = useApp(),
    all = folders ?? [],
    [to, setTo] = useState<string | null | undefined>(from),
    project = all.some((f) => f.id === moving && f.root),
    height = moving ? folderHeight(all, moving) : 0;
  const blocked = (id: string) =>
    moving !== undefined && folderPath(all, id).length + height > MAX_FOLDER_DEPTH;
  const open = (id: string | null) => openness(all, id),
    exposes = to !== undefined && from !== undefined && open(to) > open(from),
    joined = session.accounts && !exposes ? joins(all, moving ?? from, to) : undefined;
  const row = (id: string | null, name: string, depth: number) => (
    <label key={id ?? ""} style={{ paddingLeft: 12 + depth * 20 }}>
      <input
        type="radio"
        name="to"
        checked={to === id}
        disabled={id !== null && (blocked(id) || all.find((f) => f.id === id)!.level < 2)}
        onChange={() => setTo(id)}
      />
      <Icon
        n={
          id === null
            ? "inbox"
            : open(id) === 0
              ? "lock"
              : all.find((f) => f.id === id)!.root
                ? "project"
                : "folder"
        }
      />
      <span>{name}</span>
      {id === from && <small>{T("Current location", "現在の場所")}</small>}
    </label>
  );
  return (
    <Dialog
      title={title}
      onClose={() => show(null)}
      onSubmit={() => {
        if (to === undefined) return;
        show(null);
        onMove(to);
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={to === undefined || to === from}>
            {T("Move", "移動")}
          </button>
        </>
      }
    >
      <fieldset className="pick">
        <legend className="sr">{T("Move to", "移動先")}</legend>
        {moving === undefined && row(null, noProject(), 0)}
        {inOrder(all)
          .filter(({ f }) => !folderPath(all, f.id).some((x) => x.id === moving))
          .map(({ f, depth }) => row(f.id, f.name, depth))}
      </fieldset>
      {project && <p className="hint">{becomesFolder()}</p>}
      {joined && <p className="hint">{membersOf(joined)}</p>}
      {exposes && (
        <p className="hint">
          {T(
            "More people will be able to open it there.",
            "移動先では、より多くのユーザーがアクセスできるようになります。",
          )}
        </p>
      )}
      {!all.length && (
        <p className="hint">{T("There are no projects yet.", "プロジェクトはまだありません。")}</p>
      )}
    </Dialog>
  );
}

/* ---------- actions ---------- */
/** A table that spreadsheet programs open. The mark at the start tells Excel that it is not in an old encoding. */
/** A spreadsheet would run text that starts like a formula, and anyone can name a record. */
const cell = (raw: boolean) => (x: string | number) => {
  const s = !raw && typeof x === "string" && /^[=+\-@\t\r]/.test(x) ? `'${x}` : String(x);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
/** `raw` keeps text exactly as it is, for lists that are read back in. */
export const saveTable = (name: string, rows: (string | number)[][], raw = false) =>
  save(name, "csv", `\ufeff${rows.map((r) => r.map(cell(raw)).join(",")).join("\r\n")}\r\n`);
export const save = (name: string, format: ExportFormat | "csv", text: string) => {
  const a = document.createElement("a"),
    url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  a.href = url;
  a.download = `${name.replace(/[/\\:*?"<>|]/g, "-")}.${format}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
type Named = { id: string; name: string; folderId: string | null };
export function useActions() {
  const { show, attempt, folders, loadFolders, removeMeetings, session } = useApp(),
    nameOf = (id: string | null) => folders?.find((f) => f.id === id)?.name ?? noProject();
  const move = (list: string[], to: string | null) =>
    attempt(
      () => Promise.all(list.map((id) => meetingsApi.move(id, to))),
      T(`Moved to ${nameOf(to)}.`, `「${nameOf(to)}」に移動しました。`),
    );
  const moveFolder = (id: string, to: string | null) =>
    attempt(
      () => libraryApi.changeFolder(id, { parentId: to }),
      T(`Moved to ${nameOf(to)}.`, `「${nameOf(to)}」に移動しました。`),
    );
  return {
    move,
    moveFolder,
    newFolder: (parent: string | null) =>
      show(
        <FolderDialog
          parent={parent}
          onSave={(name, hidden) =>
            void attempt(
              async () => {
                const { id } = await libraryApi.makeFolder(name, parent, hidden);
                await loadFolders();
                if (parent === null || /^\/(records|folders)/.test(location.pathname)) go(`/folders/${id}`);
              },
              parent === null
                ? T("Project created.", "プロジェクトを作成しました。")
                : T("Folder created.", "フォルダを作成しました。"),
            )
          }
        />,
      ),
    star: (kind: "folders" | "meetings", id: string, on: boolean) =>
      void attempt(() => sharingApi.star(kind, id, on)),
    canShareFolders: session.accounts,
    share: (
      kind: "folders" | "meetings",
      x: { id: string; name: string; contentType?: string },
      at?: Element | null,
    ) => show(<ShareDialog kind={kind} id={x.id} name={x.name} contentType={x.contentType} at={at} />),
    renameFolder: (f: Folder) =>
      show(
        <NameDialog
          title={
            f.root ? T("Rename project", "プロジェクト名を変更") : T("Rename folder", "フォルダ名を変更")
          }
          label={f.root ? T("Project name", "プロジェクト名") : T("Folder Name", "フォルダ名")}
          action={T("Save", "保存")}
          value={f.name}
          max={100}
          onSave={(name) => void attempt(() => libraryApi.changeFolder(f.id, { name }))}
        />,
      ),
    askMoveFolder: (f: Folder) =>
      show(
        <MoveDialog
          title={
            f.root
              ? T("Move into another project", "別のプロジェクトの中に移動")
              : T("Move folder", "フォルダを移動")
          }
          from={f.parentId}
          moving={f.id}
          onMove={(to) => void moveFolder(f.id, to)}
        />,
      ),
    deleteFolder: (f: Folder) =>
      show(
        f.root ? (
          <Confirm
            title={T(`Delete the project “${f.name}”?`, `プロジェクト「${f.name}」を削除しますか？`)}
            action={T("Delete project", "プロジェクトを削除")}
            onYes={() => {
              if (
                folderPath(folders ?? [], location.pathname.split("/")[2] ?? null).some((x) => x.id === f.id)
              )
                go("/records");
              void attempt(
                () => libraryApi.removeFolder(f.id),
                T("Project deleted.", "プロジェクトを削除しました。"),
              );
            }}
          >
            {T(
              "Its folders, brief and terms are deleted. The records move to Unassigned, and the same people can open them as before.",
              "プロジェクト内のフォルダ、概要、用語が削除されます。記録は削除されず「未分類」に移動し、アクセスできるユーザーも変わりません。",
            )}
          </Confirm>
        ) : (
          <Confirm
            title={T(`Delete the folder “${f.name}”?`, `フォルダ「${f.name}」を削除しますか？`)}
            action={T("Delete folder", "フォルダを削除")}
            onYes={() => {
              if (location.pathname === `/folders/${f.id}`)
                go(f.parentId ? `/folders/${f.parentId}` : "/records");
              void attempt(
                () => libraryApi.removeFolder(f.id),
                T("Folder deleted.", "フォルダを削除しました。"),
              );
            }}
          >
            {f.parentId
              ? T(
                  `Only the folder is deleted. The meetings and folders in it move to ${nameOf(f.parentId)}.`,
                  `削除されるのはフォルダだけです。中の記録とフォルダは「${nameOf(f.parentId)}」に移動します。`,
                )
              : T(
                  "Only the folder is deleted. The meetings and folders in it move up one level.",
                  "削除されるのはフォルダだけです。中の記録とフォルダは1つ上の階層に移動します。",
                )}
          </Confirm>
        ),
      ),
    rename: (m: Named) =>
      show(
        <NameDialog
          title={T("Rename", "名前を変更")}
          label={T("Title", "タイトル")}
          action={T("Save", "保存")}
          value={m.name}
          max={200}
          onSave={(name) => void attempt(() => meetingsApi.rename(m.id, name))}
        />,
      ),
    askMove: (list: Named[]) =>
      show(
        <MoveDialog
          title={T("Move to project or folder", "プロジェクト・フォルダに移動")}
          from={list.every((m) => m.folderId === list[0]!.folderId) ? list[0]!.folderId : undefined}
          onMove={(to) =>
            void move(
              list.map((m) => m.id),
              to,
            )
          }
        />,
      ),
    downloadMarkdown: (list: Named[]) =>
      attempt(async () => {
        const parts: string[] = [];
        for (const item of list) {
          const m = await meetingsApi.get(item.id);
          const link = `${location.origin}/m/${encodeURIComponent(item.id)}`;
          parts.push(`${exportMeeting(m, "md", words())}\n<${link}>\n`);
        }
        save("OpenMimi", "md", parts.join("\n---\n\n"));
        for (const item of list) reportsApi.exported(item.id, "md");
      }),
    download: (m: Named, format: ExportFormat) =>
      attempt(async () => {
        const content = exportMeeting(await meetingsApi.get(m.id), format, words());
        if (!content)
          throw new Error(
            T("This format needs a compatible transcript.", "この形式には対応する文字起こしが必要です。"),
          );
        save(m.name, format, content);
        reportsApi.exported(m.id, format);
      }),
    remove: (list: Named[], then?: () => void) => {
      void removeMeetings(list);
      then?.();
    },
  };
}
/** The menu entry for sharing, greyed out with its reason when it cannot work. */
export const shareItem = (
  a: ReturnType<typeof useActions>,
  kind: "folders" | "meetings",
  x: { id: string; name: string; contentType?: string; root?: boolean },
): MenuItem => ({
  ...(x.root
    ? { label: T("Members", "メンバー"), icon: "people" as const }
    : { label: T("Share", "共有"), icon: "share" as const }),
  why: needsAccounts(),
  run: kind === "meetings" || a.canShareFolders ? () => a.share(kind, x) : undefined,
});
export const exportItems = (
  run: (f: ExportFormat) => void,
  m?: { timed?: boolean; segments: unknown[] },
): MenuItem[] =>
  (Object.keys(EXPORTS) as ExportFormat[])
    .filter((f) => !m || f === "md" || (m.segments.length && (f !== "srt" || m.timed !== false)))
    .map((f) => ({ label: formatName(f), icon: "download", run: () => run(f) }));
/** Saves the recording itself. The server names the file and notes the download in the activity log. */
export const mediaItem = (m: { id: string; contentType: string }): MenuItem => ({
  label: m.contentType.startsWith("video/") ? T("Video", "動画") : T("Audio", "音声"),
  icon: "download",
  run: () => {
    const a = document.createElement("a");
    a.href = `/api/meetings/${m.id}/audio?download`;
    a.download = "";
    a.click();
  },
});

/* ---------- dragging into folders ---------- */
const DRAG = "application/x-openmimi";
/** `from` is where each of them was. */
type Dragged = ({ folder: string } | { meetings: string[] }) & {
  from: (string | null)[];
  /** Not everyone can open it. */ hidden: boolean;
};
const drag = (what: Dragged) => (e: DragEvent) => {
  e.dataTransfer.setData(DRAG, JSON.stringify(what));
  e.dataTransfer.effectAllowed = "move";
};
/** null is outside any project, where only records can go. undefined is a place nothing can be dropped on. */
function useDrop(to: string | null | undefined) {
  const { move, moveFolder } = useActions(),
    { folders, show, say, session } = useApp(),
    [over, setOver] = useState(false),
    ours = (e: DragEvent) => e.dataTransfer.types.includes(DRAG);
  if (to === undefined) return { over: false, props: {} };
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (ours(e)) {
          e.preventDefault();
          setOver(true);
        }
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        if (!ours(e)) return;
        e.preventDefault();
        setOver(false);
        const d = JSON.parse(e.dataTransfer.getData(DRAG)) as Dragged;
        if ("folder" in d && d.folder === to) return;
        const all = folders ?? [],
          project = "folder" in d && all.find((f) => f.id === d.folder && f.root);
        if ("folder" in d && to === null) {
          if (!project)
            say(T("Folders stay inside a project.", "フォルダはプロジェクトの中にだけ置けます。"), true);
          return;
        }
        const run = () => void ("meetings" in d ? move(d.meetings, to) : moveFolder(d.folder, to));
        if (project) {
          show(
            <Confirm
              title={T(
                `Move “${project.name}” into another project?`,
                `「${project.name}」を別のプロジェクトの中に移動しますか？`,
              )}
              action={T("Move", "移動")}
              plain
              onYes={run}
            >
              {becomesFolder()}
              {session.accounts && ` ${membersOf(folderPath(all, to)[0]!)}`}
            </Confirm>,
          );
          return;
        }
        // A slip of the mouse should not show something private to everyone.
        if (openness(all, to) > Math.min(...d.from.map((id) => openness(all, id))))
          show(
            <Confirm
              title={T("Move to a more open place?", "アクセス範囲の広い場所に移動しますか？")}
              action={T("Move", "移動")}
              plain
              onYes={run}
            >
              {T(
                "More people will be able to open it there.",
                "移動先では、より多くのユーザーがアクセスできるようになります。",
              )}
            </Confirm>,
          );
        else {
          const joined =
            d.hidden || d.from.some((id) => openness(all, id) === 0)
              ? d.from.map((id) => joins(all, id, to)).find(Boolean)
              : undefined;
          if (joined && session.accounts)
            show(
              <Confirm
                title={T(`Move to “${joined.name}”?`, `「${joined.name}」に移動しますか？`)}
                action={T("Move", "移動")}
                plain
                onYes={run}
              >
                {membersOf(joined)}
              </Confirm>,
            );
          else run();
        }
      },
    },
  };
}

/* ---------- table ---------- */
const kind = (type: string) =>
  type === "text/plain" ? "text" : type.startsWith("video/") ? "video" : "audio";
type Kind = "all" | "folder" | "audio" | "video" | "text";
function Table({
  folders,
  meetings,
  showPlace,
}: {
  folders: Folder[];
  meetings: MeetingListItem[];
  showPlace?: boolean;
}) {
  const actions = useActions(),
    accounts = useApp().session.accounts,
    compact = useMedia("(max-width: 560px)"),
    [exporting, setExporting] = useState(false),
    [only, setOnly] = useState<Kind>("all"),
    [oldest, setOldest] = useState(false),
    [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const kinds: Record<Kind, string> = {
    all: T("All Types", "すべての種類"),
    folder: folders.every((f) => f.root)
      ? T("Projects", "プロジェクト")
      : folders.some((f) => f.root)
        ? T("Projects and folders", "プロジェクトとフォルダ")
        : T("Folders", "フォルダ"),
    text: T("Text", "テキスト"),
    audio: T("Audio", "音声"),
    video: T("Video", "動画"),
  };
  const shown = useMemo(() => {
    const l = meetings.filter((m) => only === "all" || kind(m.contentType) === only);
    return oldest ? l.reverse() : l;
  }, [meetings, only, oldest]);
  const places = only === "all" || only === "folder" ? folders : [],
    chosen = shown.filter((m) => picked.has(m.id)),
    mayChange = chosen.every((m) => m.level === 2);
  const pick = (id: string, on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const exportLabel = exporting
      ? T("Exporting…", "書き出し中…")
      : T("Export Markdown", "Markdown で書き出す"),
    moveLabel = T("Move", "移動"),
    deleteLabel = T("Delete", "削除");
  const selection = chosen.length > 0 && (
    <div className="picked" role="toolbar" aria-label={T("Selected records", "選択した記録")}>
      <div className="selection-count" aria-live="polite">
        <b>{N(chosen.length, "selected", "selected", compact ? "件選択" : "件を選択中")}</b>
        {!mayChange && <small>{T("View only", "閲覧のみ")}</small>}
      </div>
      <button
        className="button"
        aria-label={exportLabel}
        title={exportLabel}
        disabled={exporting}
        onClick={() => {
          setExporting(true);
          void actions.downloadMarkdown(chosen).finally(() => setExporting(false));
        }}
      >
        <Icon n="download" />
        <span>{exportLabel}</span>
      </button>
      <button
        className="button"
        aria-label={moveLabel}
        title={moveLabel}
        disabled={!mayChange}
        onClick={() => actions.askMove(chosen)}
      >
        <Icon n="folderMove" />
        <span>{moveLabel}</span>
      </button>
      <button
        className="button danger"
        aria-label={deleteLabel}
        title={deleteLabel}
        disabled={!mayChange}
        onClick={() => actions.remove(chosen, () => setPicked(new Set()))}
      >
        <Icon n="trash" />
        <span>{deleteLabel}</span>
      </button>
      <IconButton icon="x" label={T("Clear selection", "選択を解除")} onClick={() => setPicked(new Set())} />
    </div>
  );
  return (
    <>
      <table className={selection ? "records-selected" : ""}>
        <thead>
          <tr>
            <th className="tick">
              {shown.length > 0 && (
                <Checkbox
                  label={T("Select all", "すべて選択")}
                  on={chosen.length === shown.length}
                  some={chosen.length > 0 && chosen.length < shown.length}
                  onChange={(on) => setPicked(new Set(on ? shown.map((m) => m.id) : []))}
                />
              )}
            </th>
            <th className="name">
              {selection}
              <Menu
                label={T("Type", "種類")}
                align="start"
                items={(Object.keys(kinds) as Kind[])
                  .filter((k) => k !== "folder" || folders.length)
                  .map((k) => ({ label: kinds[k], on: k === only, run: () => setOnly(k) }))}
              >
                <button type="button" className="sort">
                  {kinds[only]}
                  <Icon n="down" size={12} />
                </button>
              </Menu>
            </th>
            <th className="long">{T("Duration", "長さ")}</th>
            <th className="date" aria-sort={oldest ? "ascending" : "descending"}>
              <button
                type="button"
                className={`sort on ${oldest ? "flip" : ""}`}
                onClick={() => setOldest(!oldest)}
              >
                {T("Date created", "作成日")}
                <Icon n="arrow" size={12} />
              </button>
            </th>
            <th className={`who ${accounts ? "" : "off"}`} title={accounts ? undefined : needsAccounts()}>
              {T("Creator", "作成者")}
            </th>
          </tr>
        </thead>
        <tbody>
          {places.map((f) => (
            <FolderRow key={f.id} f={f} />
          ))}
          {shown.map((m) => (
            <MeetingRow
              key={m.id}
              compact={compact}
              m={m}
              on={picked.has(m.id)}
              onPick={(on) => pick(m.id, on)}
              dragging={picked.has(m.id) ? chosen : [m]}
              showPlace={showPlace}
            />
          ))}
        </tbody>
      </table>
      {!places.length && !shown.length && (
        <p className="none">{T("No records of this type.", "この種類の記録はありません。")}</p>
      )}
    </>
  );
}
const starItem = (f: Folder, a: ReturnType<typeof useActions>): MenuItem => ({
  label: f.starred ? T("Remove star", "スターを外す") : T("Add star", "スターを付ける"),
  icon: "star",
  run: () => a.star("folders", f.id, !f.starred),
});
export const folderItems = (f: Folder, a: ReturnType<typeof useActions>): MenuItem[] =>
  f.level < 2
    ? [starItem(f, a), shareItem(a, "folders", f)]
    : [
        starItem(f, a),
        { label: T("Rename", "名前を変更"), icon: "edit", run: () => a.renameFolder(f) },
        {
          label: f.root ? T("New folder", "フォルダを作成") : T("New subfolder", "サブフォルダを作成"),
          icon: "folderPlus",
          run: () => a.newFolder(f.id),
        },
        {
          label: f.root ? T("Move into another project", "別のプロジェクトの中に移動") : T("Move", "移動"),
          icon: "folderMove",
          run: () => a.askMoveFolder(f),
        },
        shareItem(a, "folders", f),
        null,
        {
          label: f.root ? T("Delete project", "プロジェクトを削除") : T("Delete folder", "フォルダを削除"),
          icon: "trash",
          danger: true,
          run: () => a.deleteFolder(f),
        },
      ];
const Private = () => (
  <span className="private" title={T("Private", "非公開")}>
    <Icon n="lock" size={13} />
  </span>
);
function FolderRow({
  f,
  listed,
}: {
  f: Folder;
  /** In the list of projects, which goes by their latest update. */ listed?: boolean;
}) {
  const a = useActions(),
    drop = useDrop(f.level === 2 ? f.id : undefined);
  return (
    <tr
      draggable={f.level === 2}
      onDragStart={drag({ folder: f.id, from: [f.parentId], hidden: f.everyone === 0 })}
      {...drop.props}
      className={drop.over ? "over" : ""}
    >
      <td className="tick" />
      <td className="name">
        <div>
          <PlaceIcon project={f.root} />
          <Link to={`/folders/${f.id}`}>{f.name}</Link>
          {f.everyone === 0 && <Private />}
          <span className="tools">
            <Star on={f.starred} onChange={(on) => a.star("folders", f.id, on)} />
            <Menu label={f.name} items={folderItems(f, a)}>
              <IconButton icon="more" label={T(`More for ${f.name}`, `${f.name} のメニュー`)} />
            </Menu>
          </span>
        </div>
      </td>
      {!listed && <td className="long">--</td>}
      <td className="date">{when(listed ? f.updatedAt : f.createdAt)}</td>
      <td className="who">
        <Creator id={f.ownerId} />
      </td>
    </tr>
  );
}
function MeetingRow({
  compact,
  m,
  on,
  onPick,
  dragging,
  showPlace,
}: {
  compact: boolean;
  m: MeetingListItem;
  on: boolean;
  onPick: (on: boolean) => void;
  dragging: MeetingListItem[];
  showPlace?: boolean;
}) {
  const a = useActions(),
    { folders } = useApp(),
    state = m.bot ? botPhase(m.bot) : stateName(m.status),
    place =
      showPlace && folders
        ? folderPath(folders, m.folderId)
            .map((f) => f.name)
            .join(" / ")
        : "",
    edit = m.level === 2;
  return (
    <tr
      draggable={edit}
      onDragStart={drag({
        meetings: dragging.map((x) => x.id),
        from: dragging.map((x) => x.folderId),
        hidden: dragging.some((x) => x.everyone === 0),
      })}
      aria-selected={on}
      className={on ? "on" : ""}
    >
      <td className="tick">
        <Checkbox label={T(`Select ${m.name}`, `${m.name} を選択`)} on={on} onChange={onPick} />
      </td>
      <td className={compact ? "name compact-record" : "name"} colSpan={compact ? 2 : 1}>
        <div>
          <FileIcon type={m.contentType} />
          <Link to={`/m/${m.id}`} aria-label={m.name} title={m.name}>
            {compact ? (
              <>
                <span>{m.name}</span>
                <small>
                  {when(m.createdAt)}
                  {m.duration !== null && " · " + length(m.duration)}
                </small>
              </>
            ) : (
              m.name
            )}
          </Link>
          {m.everyone === 0 && <Private />}
          {m.isPublic && !state && <SharedTag />}
          {state && <span className={`pill ${m.status}`}>{state}</span>}
          {place && (
            <span className="pill place" title={place}>
              {place}
            </span>
          )}
          <span className="tools">
            <Star on={m.starred} onChange={(x) => a.star("meetings", m.id, x)} />
            <Menu
              label={m.name}
              items={[
                edit && { label: T("Rename", "名前を変更"), icon: "edit", run: () => a.rename(m) },
                edit && { label: T("Move", "移動"), icon: "folderMove", run: () => a.askMove([m]) },
                shareItem(a, "meetings", m),
                ...(m.status === "ready" || m.status === "summarizing"
                  ? [
                      null,
                      ...exportItems((f) => void a.download(m, f)),
                      m.contentType !== "text/plain" && m.contentType !== "video/link" && mediaItem(m),
                    ]
                  : []),
                ...(edit
                  ? [
                      null,
                      {
                        label: T("Delete", "削除"),
                        icon: "trash" as const,
                        danger: true,
                        run: () => a.remove([m]),
                      },
                    ]
                  : []),
              ]}
            >
              <IconButton icon="more" label={T(`More for ${m.name}`, `${m.name} のメニュー`)} />
            </Menu>
          </span>
        </div>
      </td>
      {!compact && (
        <>
          <td className="long">{length(m.duration)}</td>
          <td className="date">{when(m.createdAt)}</td>
          <td className="who">
            <Creator id={m.ownerId} />
          </td>
        </>
      )}
    </tr>
  );
}

/** What was deleted, with the way back and the way out. */
function TrashTable({ meetings }: { meetings: MeetingListItem[] }) {
  const { restoreMeetings, attempt, show } = useApp(),
    [picked, setPicked] = useState<ReadonlySet<string>>(new Set()),
    chosen = meetings.filter((m) => picked.has(m.id)),
    clear = () => setPicked(new Set());
  const ask = (list: MeetingListItem[]) =>
    show(
      <Confirm
        title={
          list.length === 1
            ? T(`Delete “${list[0]!.name}” permanently?`, `「${list[0]!.name}」を完全に削除しますか？`)
            : T(`Delete ${list.length} records permanently?`, `${list.length}件の記録を完全に削除しますか？`)
        }
        action={T("Delete permanently", "完全に削除")}
        onYes={() => {
          clear();
          void attempt(
            async () => {
              for (const m of list) await libraryApi.removeForever(m.id);
            },
            T("Deleted permanently.", "完全に削除しました。"),
          );
        }}
      >
        {T(
          "The recording, transcript and minutes are deleted for everyone. This cannot be undone.",
          "録音、文字起こし、議事録がすべて削除され、全員が閲覧できなくなります。元に戻すことはできません。",
        )}
      </Confirm>,
    );
  const back = (list: MeetingListItem[]) => {
    clear();
    void restoreMeetings(list.map((m) => m.id));
  };
  return (
    <>
      <div className="picked trash-bar" role="toolbar" aria-label={T("Trash", "ゴミ箱")}>
        {chosen.length ? (
          <>
            <b>{N(chosen.length, "selected", "selected", "件を選択中")}</b>
            <button className="button" onClick={() => back(chosen)}>
              <Icon n="restore" />
              {T("Restore", "元に戻す")}
            </button>
            <button className="button danger" onClick={() => ask(chosen)}>
              <Icon n="trash" />
              {T("Delete permanently", "完全に削除")}
            </button>
            <IconButton icon="x" label={T("Clear selection", "選択を解除")} onClick={clear} />
          </>
        ) : (
          <>
            <p>
              {T(
                "Records stay here until you delete them permanently.",
                "完全に削除するまで、記録はここに残ります。",
              )}
            </p>
            <button className="button danger" onClick={() => ask(meetings)}>
              {T("Empty trash", "ゴミ箱を空にする")}
            </button>
          </>
        )}
      </div>
      <table className={chosen.length ? "picking" : ""}>
        <thead>
          <tr>
            <th className="tick">
              <Checkbox
                label={T("Select all", "すべて選択")}
                on={chosen.length === meetings.length}
                some={chosen.length > 0 && chosen.length < meetings.length}
                onChange={(on) => setPicked(new Set(on ? meetings.map((m) => m.id) : []))}
              />
            </th>
            <th className="name">{T("Name", "名前")}</th>
            <th className="long">{T("Duration", "長さ")}</th>
            <th className="date">{T("Date deleted", "削除日")}</th>
            <th className="who">{T("Creator", "作成者")}</th>
          </tr>
        </thead>
        <tbody>
          {meetings.map((m) => (
            <tr key={m.id} className={picked.has(m.id) ? "on" : ""}>
              <td className="tick">
                <Checkbox
                  label={T(`Select ${m.name}`, `${m.name} を選択`)}
                  on={picked.has(m.id)}
                  onChange={(on) =>
                    setPicked((p) => {
                      const n = new Set(p);
                      if (on) n.add(m.id);
                      else n.delete(m.id);
                      return n;
                    })
                  }
                />
              </td>
              <td className="name">
                <div>
                  <FileIcon type={m.contentType} />
                  <span className="title-text">{m.name}</span>
                  <span className="tools">
                    <IconButton icon="restore" label={T("Restore", "元に戻す")} onClick={() => back([m])} />
                    <IconButton
                      icon="trash"
                      label={T("Delete permanently", "完全に削除")}
                      onClick={() => ask([m])}
                    />
                  </span>
                </div>
              </td>
              <td className="long">{length(m.duration)}</td>
              <td className="date">{when(m.deletedAt!)}</td>
              <td className="who">
                <Creator id={m.ownerId} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
const Loading = () => (
  <div className="skeleton" role="status" aria-label={T("Loading", "読み込み中")}>
    {Array.from({ length: 6 }, (_, i) => (
      <i key={i} />
    ))}
  </div>
);
const Failed = ({ text, retry }: { text: string; retry: () => void }) => (
  <div className="notice bad" role="alert">
    <Icon n="alert" />
    <p>{text}</p>
    <button className="button" onClick={retry}>
      {T("Try again", "再試行")}
    </button>
  </div>
);

function Rescued() {
  const { rescued, busy, sendSaved, dropSaved, show } = useApp();
  if (busy) return null;
  return rescued.map((r) => (
    <div className="notice" key={r.id}>
      <Icon n="mic" />
      <p>
        {T(
          `The recording you started ${when(r.startedAt)} was never uploaded.`,
          `${when(r.startedAt)} に開始した録音がアップロードされていません。`,
        )}
      </p>
      <button className="button primary" onClick={() => void sendSaved(r)}>
        {T("Upload", "アップロード")}
      </button>
      <button
        className="button plain danger"
        onClick={() =>
          show(
            <Confirm
              title={T("Delete this recording?", "この録音を削除しますか？")}
              action={T("Delete", "削除")}
              onYes={() => dropSaved(r)}
            >
              {T("This cannot be undone.", "元に戻すことはできません。")}
            </Confirm>,
          )
        }
      >
        {T("Delete", "削除")}
      </button>
    </div>
  ));
}

/* ---------- pages ---------- */
const useTitle = (t: string) =>
  useEffect(() => {
    document.title = t ? `${t} · OpenMimi` : "OpenMimi";
  }, [t]);
function greeting() {
  const h = new Date().getHours();
  return h < 5 || h >= 18
    ? T("Good evening", "こんばんは")
    : h < 12
      ? T("Good morning", "おはようございます")
      : T("Good afternoon", "こんにちは");
}
/** The lists that are not folders, with what to say when one is empty. */
export const views = (): Record<
  View,
  { icon: IconName; name: string; personal?: boolean; empty: string; hint: string }
> => ({
  recent: {
    icon: "clock",
    name: T("Recent", "最近"),
    empty: T("No records yet", "記録はまだありません"),
    hint: T("Your meetings will be listed here.", "会議がここに表示されます。"),
  },
  starred: {
    icon: "star",
    name: T("Starred", "スター付き"),
    empty: T("Nothing starred yet", "スター付きの記録はありません"),
    hint: T(
      "Star a record, project or folder to find it here quickly.",
      "記録、プロジェクト、フォルダにスターを付けると、ここからすぐに開けます。",
    ),
  },
  mine: {
    icon: "user",
    name: T("Created by me", "自分が作成"),
    personal: true,
    empty: T("Nothing created by you yet", "自分が作成した記録はありません"),
    hint: T(
      "Meetings you record or upload are listed here.",
      "自分が録音・アップロードした会議がここに表示されます。",
    ),
  },
  shared: {
    icon: "share",
    name: T("Shared with me", "共有された記録"),
    personal: true,
    empty: T("Nothing shared with you yet", "共有された記録はありません"),
    hint: T(
      "Records, projects and folders someone shares with you by name are listed here.",
      "個別に共有された記録、プロジェクト、フォルダがここに表示されます。",
    ),
  },
  trash: {
    icon: "trash",
    name: T("Trash", "ゴミ箱"),
    empty: T("Trash is empty", "ゴミ箱は空です"),
    hint: T("Deleted records can be restored from here.", "削除した記録をここから元に戻せます。"),
  },
});
/** Folders that belong in a view, next to its records. */
const foldersIn = (view: View, all: Folder[], me?: string) =>
  view === "starred"
    ? all.filter((f) => f.starred)
    : view === "mine"
      ? all.filter((f) => f.ownerId === me)
      : view === "shared"
        ? all.filter((f) => f.given)
        : [];

export function Home() {
  const [view, setView] = useState<View>("recent"),
    { list, problem, retry } = useMeetings({ view }),
    { version, folders, session } = useApp(),
    places = foldersIn(view, folders ?? [], session.me?.id),
    v = views(),
    projects = (folders ?? []).filter((f) => f.root),
    starred = projects.filter((f) => f.starred),
    ways = useWays(),
    [usage, setUsage] = useState<Usage | null>(null);
  useTitle("");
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
    <div className="card home">
      <div className="home-main">
        <Rescued />
        <h1>
          <span aria-hidden="true">👋</span>
          {greeting()}
        </h1>
        <p className="sub">
          {T(
            "Record or upload a meeting to get a transcript and minutes.",
            "会議を録音またはアップロードすると、文字起こしと議事録を作成します。",
          )}
        </p>
        <div className="ways-grid">
          {ways.map((w) =>
            w.run ? (
              <button key={w.label} type="button" className={`way ${w.tone}`} onClick={w.run}>
                <Icon n={w.icon} size={20} />
                <span>
                  {w.label}
                  {w.hint && <small>{w.hint}</small>}
                </span>
              </button>
            ) : (
              <Off key={w.label} className="way" label={w.label} why={w.why}>
                <Icon n={w.icon} size={20} />
                <span>{w.label}</span>
              </Off>
            ),
          )}
          <RecorderPromo placement="shortcut" />
        </div>
        {projects.length > 0 && (
          <>
            <h2>{T("Starred projects", "スター付きプロジェクト")}</h2>
            {starred.length ? (
              <div className="quick">
                {starred.map((f) => (
                  <Link key={f.id} to={`/folders/${f.id}`} title={f.name}>
                    <PlaceIcon project />
                    <span>{f.name}</span>
                    {f.everyone === 0 && <Private />}
                  </Link>
                ))}
              </div>
            ) : (
              <p className="quick-hint">
                {T(
                  "Star a project to open it from here and from the sidebar.",
                  "プロジェクトにスターを付けると、ここやサイドバーからすぐに開けます。",
                )}{" "}
                <Link to="/records">{T("See projects", "プロジェクトを見る")}</Link>
              </p>
            )}
          </>
        )}
        <h2>{T("Records", "記録")}</h2>
        <div className="chips">
          {(["recent", "starred", "mine", "shared"] as const).map((k) =>
            v[k].personal && !session.accounts ? (
              <Off key={k} className="chip" label={v[k].name} why={needsAccounts()}>
                <Icon n={v[k].icon} size={14} />
                {v[k].name}
              </Off>
            ) : (
              <button
                key={k}
                type="button"
                className={`chip ${k === view ? "on" : ""}`}
                aria-pressed={k === view}
                onClick={() => setView(k)}
              >
                <Icon n={v[k].icon} size={14} />
                {v[k].name}
              </button>
            ),
          )}
        </div>
        {problem && <Failed text={problem} retry={retry} />}
        {list ? (
          list.length || places.length ? (
            <Table key={view} folders={places} meetings={list} showPlace />
          ) : (
            <Empty art={view === "recent" ? "wave" : v[view].icon} title={v[view].empty}>
              {v[view].hint}
            </Empty>
          )
        ) : (
          !problem && <Loading />
        )}
      </div>
      <aside>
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
    </div>
  );
}

function TreeItem({
  to,
  folder,
  icon,
  children,
  depth = 0,
  on,
  tools,
}: {
  to: string;
  folder?: string | null;
  icon: IconName;
  children: string;
  depth?: number;
  on: boolean;
  tools?: ReactNode;
}) {
  const drop = useDrop(folder ?? null),
    { folders } = useApp(),
    inside = folder !== undefined;
  return (
    <div
      className={`tree-item ${on ? "on" : ""} ${drop.over ? "over" : ""}`}
      style={{ paddingLeft: 12 + depth * 20 }}
      {...(inside ? drop.props : {})}
      {...(folder
        ? {
            draggable: true,
            onDragStart: drag({
              folder,
              from: [(folders ?? []).find((f) => f.id === folder)?.parentId ?? null],
              hidden: (folders ?? []).some((f) => f.id === folder && f.everyone === 0),
            }),
          }
        : {})}
    >
      <Link to={to} draggable={false} aria-current={on ? "page" : undefined}>
        <Icon n={icon} />
        <span>{children}</span>
      </Link>
      {tools}
    </div>
  );
}
function Tree({ where }: { where: Where | "all" | "projects" }) {
  const { folders, session } = useApp(),
    a = useActions(),
    v = views(),
    folder = typeof where === "object" && "folder" in where ? where.folder : undefined;
  const view = (k: View) =>
    v[k].personal && !session.accounts ? (
      <Off key={k} className="tree-item" label={v[k].name} why={needsAccounts()}>
        <Icon n={v[k].icon} />
        {v[k].name}
      </Off>
    ) : (
      <TreeItem
        key={k}
        to={`/records/${k}`}
        icon={v[k].icon}
        on={typeof where === "object" && "view" in where && where.view === k}
      >
        {v[k].name}
      </TreeItem>
    );
  return (
    <nav className="tree" aria-label={T("Projects", "プロジェクト")}>
      {(["recent", "starred", "mine", "shared"] as const).map(view)}
      <hr />
      <TreeItem
        to={ALL}
        icon="list"
        on={where === "all"}
        tools={
          <IconButton
            className="add"
            icon="plus"
            size={12}
            label={T("Create new project", "新しいプロジェクトを作成")}
            onClick={() => a.newFolder(null)}
          />
        }
      >
        {allProjects()}
      </TreeItem>
      <TreeItem to={UNASSIGNED} folder={null} icon="inbox" on={folder === null}>
        {noProject()}
      </TreeItem>
      {inOrder(folders ?? [])
        .filter(({ f }) => folderPath(folders!, f.id)[0]!.root)
        .map(({ f, depth }) => (
          <TreeItem
            key={f.id}
            to={`/folders/${f.id}`}
            folder={f.level === 2 ? f.id : undefined}
            icon={f.everyone === 0 ? "lock" : f.root ? "project" : "folder"}
            depth={depth}
            on={folder === f.id}
            tools={
              <Menu label={f.name} items={folderItems(f, a)}>
                <IconButton icon="more" size={14} label={T(`More for ${f.name}`, `${f.name} のメニュー`)} />
              </Menu>
            }
          >
            {f.name}
          </TreeItem>
        ))}
      <hr />
      {view("trash")}
    </nav>
  );
}
/** On a phone, where the tree has no room, this is the way to the other lists. */
function Lists({ where }: { where: Where | "all" | "projects" }) {
  const { session } = useApp(),
    view = typeof where === "object" && "view" in where ? where.view : null;
  return (
    <Menu
      label={T("Lists", "一覧")}
      align="start"
      items={[
        {
          label: T("Projects", "プロジェクト"),
          icon: "project",
          on: where === "projects",
          run: () => go(PROJECTS),
        },
        { label: allProjects(), icon: "list", on: where === "all", run: () => go(ALL) },
        {
          label: noProject(),
          icon: "inbox",
          on: typeof where === "object" && "folder" in where,
          run: () => go(UNASSIGNED),
        },
        null,
        ...(Object.entries(views()) as [View, ReturnType<typeof views>[View]][])
          .filter(([, x]) => !x.personal || session.accounts)
          .map(([k, x]) => ({ label: x.name, icon: x.icon, on: k === view, run: () => go(`/records/${k}`) })),
      ]}
    >
      <IconButton className="phone-only" icon="down" size={14} label={T("Choose a list", "一覧を選択")} />
    </Menu>
  );
}
const NewRecording = ({ folder }: { folder: string | null }) => {
  const ways = useWays(folder);
  return (
    <Menu label={T("New Recording", "新しい記録")} items={ways}>
      <button type="button" className="button primary">
        <Icon n="plus" size={14} />
        {T("New Recording", "新しい記録")}
      </button>
    </Menu>
  );
};

/** Everything to choose from: all records, those without a project, and the projects with the latest update first. */
export function ProjectsPage() {
  const { folders, session } = useApp(),
    a = useActions(),
    projects = folders?.filter((f) => f.root);
  useTitle(T("Projects", "プロジェクト"));
  const place = (to: string, icon: IconName, name: string) => (
    <tr>
      <td className="tick" />
      <td className="name">
        <div>
          <span className="folder-icon">
            <Icon n={icon} size={18} />
          </span>
          <Link to={to}>{name}</Link>
        </div>
      </td>
      <td className="date">--</td>
      <td className="who">--</td>
    </tr>
  );
  return (
    <div className="card records">
      <Tree where="projects" />
      <div className="listing">
        <header>
          <div className="heading">
            <h1>
              <PlaceIcon project />
              <span>{T("Projects", "プロジェクト")}</span>
              <Lists where="projects" />
            </h1>
          </div>
          <button type="button" className="button" onClick={() => a.newFolder(null)}>
            <Icon n="plus" />
            <span>{T("New project", "新しいプロジェクト")}</span>
          </button>
          <NewRecording folder={null} />
        </header>
        <Rescued />
        {projects ? (
          <table>
            <thead>
              <tr>
                <th className="tick" />
                <th className="name">{T("Name", "名前")}</th>
                <th className="date" aria-sort="descending">
                  {T("Last updated", "最終更新")}
                </th>
                <th
                  className={`who ${session.accounts ? "" : "off"}`}
                  title={session.accounts ? undefined : needsAccounts()}
                >
                  {T("Creator", "作成者")}
                </th>
              </tr>
            </thead>
            <tbody>
              {place(ALL, "list", allProjects())}
              {place(UNASSIGNED, "inbox", noProject())}
              {projects.map((f) => (
                <FolderRow key={f.id} f={f} listed />
              ))}
            </tbody>
          </table>
        ) : (
          <Loading />
        )}
      </div>
    </div>
  );
}
/** The records of a project or folder, one of the library views, or a project tab. */
export function Records({
  where,
  projectTab = "records",
}: {
  where: Where | "all";
  projectTab?: "records" | "knowledge" | "about";
}) {
  const { list, problem, retry } = useMeetings(where === "all" ? { view: "recent" } : where),
    { folders, session } = useApp(),
    a = useActions(),
    all = where === "all",
    folder = !all && "folder" in where ? where.folder : undefined,
    view = !all && "view" in where ? where.view : null,
    v = view && views()[view];
  const here = folder ? folders!.find((f) => f.id === folder)! : null,
    inside = view
      ? foldersIn(view, folders ?? [], session.me?.id)
      : here
        ? folders!.filter((f) => f.parentId === here.id)
        : [];
  const title = here?.name ?? v?.name ?? (all ? allProjects() : noProject()),
    path = here ? folderPath(folders!, here.parentId) : [],
    knowledge = here?.root && projectTab === "knowledge",
    compact = here?.root && projectTab !== "records",
    projectButton = compact ? "button knowledge-project-shortcut" : "button";
  useTitle(title);
  return (
    <div className="card records">
      <Tree where={where} />
      <div className="listing">
        <header className={compact ? "knowledge-project-head" : undefined}>
          <div className="heading">
            {!v && (
              <p className="crumbs">
                <Link to={PROJECTS}>{T("Projects", "プロジェクト")}</Link>
                {path.map((f) => (
                  <span key={f.id}>
                    <Icon n="right" size={12} />
                    <Link to={`/folders/${f.id}`}>{f.name}</Link>
                  </span>
                ))}
              </p>
            )}
            <h1>
              {v ? (
                <Icon n={v.icon} size={20} />
              ) : here ? (
                <PlaceIcon project={here.root} />
              ) : (
                <span className="folder-icon">
                  <Icon n={all ? "list" : "inbox"} size={20} />
                </span>
              )}
              <span>{title}</span>
              {!here && <Lists where={where} />}
              {here && (
                <>
                  {here.everyone === 0 && <Private />}
                  <Menu label={here.name} align="start" items={folderItems(here, a)}>
                    <IconButton
                      icon="down"
                      size={14}
                      label={
                        here.root
                          ? T("Project menu", "プロジェクトのメニュー")
                          : T("Folder menu", "フォルダのメニュー")
                      }
                    />
                  </Menu>
                  <Star on={here.starred} onChange={(on) => a.star("folders", here.id, on)} />
                </>
              )}
            </h1>
          </div>
          {here?.root && (
            <Link
              className={projectButton}
              to={`/ask/project/${here.id}`}
              aria-label={T("Ask AI", "AIに質問")}
              title={T("Ask AI", "AIに質問")}
            >
              <Icon n="spark" />
              <span>{T("Ask AI", "AIに質問")}</span>
            </Link>
          )}
          {here && a.canShareFolders && (
            <button
              type="button"
              className={projectButton}
              aria-label={here.root ? T("Members", "メンバー") : T("Share", "共有")}
              title={here.root ? T("Members", "メンバー") : T("Share", "共有")}
              onClick={() => a.share("folders", here)}
            >
              <Icon n={here.root ? "people" : "share"} />
              <span>{here.root ? T("Members", "メンバー") : T("Share", "共有")}</span>
            </button>
          )}
          {here?.level === 2 && !compact && (
            <button type="button" className="button" onClick={() => a.newFolder(here.id)}>
              <Icon n="folderPlus" />
              <span>{T("New folder", "新しいフォルダ")}</span>
            </button>
          )}
          {view !== "trash" && <NewRecording folder={here && here.level < 2 ? null : (folder ?? null)} />}
        </header>
        {here?.root && (
          <nav className="tabs project-tabs" aria-label={T("Project views", "プロジェクトの表示")}>
            {(
              [
                ["records", T("Records", "記録")],
                ["knowledge", T("Knowledge", "ナレッジ")],
                ["about", T("Project info", "プロジェクト情報")],
              ] as const
            ).map(([tab, label]) => (
              <Link
                key={tab}
                to={`/folders/${here.id}${tab === "records" ? "" : `/${tab}`}`}
                aria-current={projectTab === tab ? "page" : undefined}
              >
                {label}
              </Link>
            ))}
          </nav>
        )}
        {here && knowledge ? (
          <Suspense fallback={<Loading />}>
            <ProjectKnowledge key={here.id} project={here} />
          </Suspense>
        ) : here?.root && projectTab === "about" ? (
          <ProjectInfo key={here.id} project={here} />
        ) : (
          <>
            {view !== "trash" && <Rescued />}
            {(all || view === "recent") && <RecorderPromo />}
            {problem && <Failed text={problem} retry={retry} />}
            {list && folders ? (
              list.length || inside.length ? (
                view === "trash" ? (
                  <TrashTable meetings={list} />
                ) : (
                  <Table folders={inside} meetings={list} showPlace={!here && folder !== null} />
                )
              ) : (
                <Empty
                  art={v?.icon ?? "folder"}
                  title={
                    v?.empty ??
                    (here
                      ? here.root
                        ? T("This project is empty", "このプロジェクトは空です")
                        : T("This folder is empty", "このフォルダは空です")
                      : all
                        ? T("No records yet", "記録はまだありません")
                        : T("Nothing unassigned", "未分類の記録はありません"))
                  }
                >
                  {v?.hint ??
                    (here
                      ? T(
                          "Record or upload a meeting here, or drag records in from another folder.",
                          "ここに会議を録音・アップロードするか、別のフォルダから記録をドラッグしてください。",
                        )
                      : all
                        ? T(
                            "Record or upload a meeting to get started.",
                            "会議を録音またはアップロードして始めましょう。",
                          )
                        : T(
                            "Records saved without a project are listed here.",
                            "プロジェクトを選ばずに保存した記録がここに表示されます。",
                          ))}
                </Empty>
              )
            ) : (
              !problem && <Loading />
            )}
          </>
        )}
      </div>
    </div>
  );
}
