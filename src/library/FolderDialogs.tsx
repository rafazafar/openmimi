import { useState } from "react";
import { type Folder, folderHeight, foldersInOrder, MAX_FOLDER_DEPTH } from "../../shared/library";
import { noProject, T } from "../prefs";
import { useApp } from "../store";
import { Dialog, Icon, Select } from "../ui";
import { openness, joins, becomesFolder, membersOf } from "./move";

export function NameDialog({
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
      submit={{ label: action, disabled: !ok }}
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
export function FolderDialog({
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
      submit={{ label: T("Create", "作成"), disabled: !ok }}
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
export function MoveDialog({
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
  const open = (id: string | null) => openness(all, id),
    exposes = to !== undefined && from !== undefined && open(to) > open(from),
    joined = session.accounts && !exposes ? joins(all, moving ?? from, to) : undefined;
  const row = (folder: Folder | null, depth: number) => {
    const id = folder?.id ?? null;
    const tooDeep = moving !== undefined && depth + 1 + height > MAX_FOLDER_DEPTH;
    return (
      <label key={id ?? ""} style={{ paddingLeft: 12 + depth * 20 }}>
        <input
          type="radio"
          name="to"
          checked={to === id}
          disabled={folder !== null && (tooDeep || folder.level < 2)}
          onChange={() => setTo(id)}
        />
        <Icon n={!folder ? "inbox" : open(id) === 0 ? "lock" : folder.root ? "project" : "folder"} />
        <span>{folder?.name ?? noProject()}</span>
        {id === from && <small>{T("Current location", "現在の場所")}</small>}
      </label>
    );
  };
  return (
    <Dialog
      title={title}
      onClose={() => show(null)}
      onSubmit={() => {
        if (to === undefined) return;
        show(null);
        onMove(to);
      }}
      submit={{ label: T("Move", "移動"), disabled: to === undefined || to === from }}
    >
      <fieldset className="pick">
        <legend className="sr">{T("Move to", "移動先")}</legend>
        {moving === undefined && row(null, 0)}
        {foldersInOrder(all)
          .filter(({ path }) => !path.some((x) => x.id === moving))
          .map(({ folder, depth }) => row(folder, depth))}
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
