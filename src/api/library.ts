import { folderCreate, folderEdit, type FolderEdit } from "../../shared/contracts/library";
import { send, endpoint } from "./contract";
import type { Project } from "../../shared/projects";
import { type Folder, type View } from "../../shared/library";
import { type MeetingListItem } from "../../shared/meetings";
import { call, read } from "./transport";

/** A list of records: one of the views, or one folder, where null is outside any project. */
export type Where = { view: View; project?: string | null } | { folder: string | null };

export const libraryApi = {
  search: (q: string, filter?: { folder?: string; speaker?: string }) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (filter?.folder) params.set("folder", filter.folder);
    if (filter?.speaker) params.set("speaker", filter.speaker);
    return read<MeetingListItem[]>(`/meetings?${params}`);
  },
  list: (w: Where) => {
    const params = new URLSearchParams();
    if ("view" in w) {
      params.set("view", w.view);
      if (w.project !== undefined) params.set("project", w.project ?? "none");
    } else params.set("folder", w.folder ?? "none");
    return read<MeetingListItem[]>(`/meetings?${params}`);
  },
  restore: (id: string) => call(`/trash/${id}/restore`, "POST"),
  removeForever: (id: string) => call(`/trash/${id}`, "DELETE"),
  folders: () => read<Folder[]>("/folders"),
  makeFolder: (name: string, parentId: string | null, hidden: boolean) =>
    send(folderCreate, folderCreate.path, { name, parentId, private: hidden }),
  changeFolder: (id: string, change: FolderEdit) =>
    send(folderEdit, endpoint(folderEdit.path, { id }), change),
  project: (id: string) => read<Project>(`/projects/${id}`),
  describe: async (id: string, p: Project) =>
    ((await (await call(`/projects/${id}`, "PUT", p)).json()) as { rev: number }).rev,
  removeFolder: (id: string) => call(`/folders/${id}`, "DELETE"),
};
