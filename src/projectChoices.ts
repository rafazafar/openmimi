import { useMemo } from "react";
import { type Folder, foldersInOrder } from "../shared/library";
import { useApp } from "./store";

export type Destination = Pick<Folder, "id" | "name" | "root" | "starred"> & {
  path: string;
  parentId: string | null;
  parent: string;
  depth: number;
};
export type Destinations = ReadonlyMap<string, Destination>;

/** Preserve recency within each group and keep folders with their project. */
function destinations(
  folders: Folder[],
  owner: string | null | undefined,
  starredFirst: boolean,
): Destinations {
  const result = new Map<string, Destination>();
  for (const { folder: f, path, depth } of foldersInOrder(folders, { starredFirst })) {
    // A person can have write access to a folder and read access to its parent.
    if (f.level !== 2 || (owner !== undefined && owner !== f.ownerId)) continue;
    const names = path.map((item) => item.name);
    result.set(f.id, {
      id: f.id,
      name: f.name,
      path: names.join(" / "),
      root: f.root,
      starred: f.starred,
      parentId: f.parentId,
      parent: names.slice(0, -1).join(" / "),
      depth,
    });
  }
  return result;
}

/** A saved recorder connection requires a destination owned by its user. */
export function useDestinations(scope: "editable" | "owned" = "editable", { starredFirst = true } = {}) {
  const { folders, session } = useApp();
  const owner = session.accounts ? session.me?.id : null;
  return useMemo(() => {
    if (scope === "owned" && owner === undefined) return new Map<string, Destination>();
    return destinations(folders ?? [], scope === "owned" ? owner : undefined, starredFirst);
  }, [folders, owner, scope, starredFirst]);
}
