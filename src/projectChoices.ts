import { useMemo } from "react";
import type { Folder } from "../shared/library";
import { useApp } from "./store";

export type Destination = Pick<Folder, "id" | "name" | "root" | "starred"> & {
  path: string;
  parentId: string | null;
  parent: string;
  depth: number;
};
export type Destinations = ReadonlyMap<string, Destination>;

/** Preserve recency within each group and keep folders with their project. */
function destinations(folders: Folder[], owner: string | null | undefined): Destinations {
  const children = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const group = children.get(f.parentId);
    if (group) group.push(f);
    else children.set(f.parentId, [f]);
  }
  children.get(null)?.sort((a, b) => Number(!!b.starred) - Number(!!a.starred));
  const result = new Map<string, Destination>();
  function visit(f: Folder, parents: string[]) {
    const path = [...parents, f.name];
    // A person may be able to write to a folder but only read its parent.
    if (f.level === 2 && (owner === undefined || owner === f.ownerId)) {
      result.set(f.id, {
        id: f.id,
        name: f.name,
        path: path.join(" / "),
        root: f.root,
        starred: f.starred,
        parentId: f.parentId,
        parent: parents.join(" / "),
        depth: parents.length,
      });
    }
    for (const child of children.get(f.id) ?? []) visit(child, path);
  }
  for (const f of children.get(null) ?? []) visit(f, []);
  return result;
}

/** A saved recorder connection requires a destination owned by its user. */
export function useDestinations(scope: "editable" | "owned" = "editable") {
  const { folders, session } = useApp();
  const owner = session.accounts ? session.me?.id : null;
  return useMemo(() => {
    if (scope === "owned" && owner === undefined) return new Map<string, Destination>();
    return destinations(folders ?? [], scope === "owned" ? owner : undefined);
  }, [folders, owner, scope]);
}
