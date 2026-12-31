import { Confirm } from "../Confirm";
import { type ExportFormat, exportMeeting } from "../../shared/transcript";
import { type Folder, folderPath } from "../../shared/library";
import { meetingsApi } from "../api/meetings";
import { libraryApi } from "../api/library";
import { sharingApi } from "../api/sharing";
import { reportsApi } from "../api/reports";
import { ShareDialog } from "../people";
import { noProject, T, words } from "../prefs";
import { useApp } from "../store";
import { go } from "../ui";
import { FolderDialog, NameDialog, MoveDialog } from "./FolderDialogs";
import { save } from "../download";

type Named = { id: string; name: string; folderId: string | null };
export function useLibraryActions() {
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
