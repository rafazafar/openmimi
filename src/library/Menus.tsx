import { type ExportFormat, EXPORTS } from "../../shared/transcript";
import type { Folder } from "../../shared/library";
import type { MeetingListItem } from "../../shared/meetings";
import { needsAccounts } from "../people";
import { formatName, T } from "../prefs";
import { IconButton, Menu, type MenuItem } from "../ui";
import { useLibraryActions } from "./useLibraryActions";

/** The menu entry for sharing, greyed out with its reason when it cannot work. */
export const shareItem = (
  a: ReturnType<typeof useLibraryActions>,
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
const starItem = (f: Folder, a: ReturnType<typeof useLibraryActions>): MenuItem => ({
  label: f.starred ? T("Remove star", "スターを外す") : T("Add star", "スターを付ける"),
  icon: "star",
  run: () => a.star("folders", f.id, !f.starred),
});
export const folderItems = (f: Folder, a: ReturnType<typeof useLibraryActions>): MenuItem[] =>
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
export function MeetingMenu({ m, includeStar }: { m: MeetingListItem; includeStar?: boolean }) {
  const a = useLibraryActions(),
    edit = m.level === 2;
  return (
    <Menu
      label={m.name}
      items={[
        !!includeStar && {
          label: m.starred ? T("Remove star", "スターを外す") : T("Add star", "スターを付ける"),
          icon: "star",
          run: () => a.star("meetings", m.id, !m.starred),
        },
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
  );
}
