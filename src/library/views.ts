import type { MeetingListItem } from "../../shared/meetings";
import type { Folder, View } from "../../shared/library";
import { T } from "../prefs";
import type { IconName } from "../ui";

export const allProjects = () => T("All projects", "すべてのプロジェクト"),
  PROJECTS = "/records",
  ALL = "/records/all",
  /** Records without a project appear here. */
  UNASSIGNED = "/records/unassigned";

export const kind = (type: string) =>
  type === "text/plain" ? "text" : type.startsWith("video/") ? "video" : "audio";
export type Kind = "all" | "folder" | "audio" | "video" | "text";

export function visibleMeetings(meetings: readonly MeetingListItem[], only: Kind, oldest: boolean) {
  const shown = meetings.filter((m) => only === "all" || kind(m.contentType) === only);
  return oldest ? shown.reverse() : shown;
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
export const foldersIn = (view: View, all: Folder[], me?: string) =>
  view === "starred"
    ? all.filter((f) => f.starred)
    : view === "mine"
      ? all.filter((f) => f.ownerId === me)
      : view === "shared"
        ? all.filter((f) => f.given)
        : [];
