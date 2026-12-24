/** What someone may do with a folder or record: 0 nothing, 1 view, 2 edit. */
export type Level = 0 | 1 | 2;
export const isLevel = (v: unknown): v is Level => v === 0 || v === 1 || v === 2;
/** Shared by folders and records. `level` is what the person asking may do, `everyone` what the whole workspace may do. */
export type Access = {
  ownerId: string | null;
  level: Level;
  everyone: Level;
  starred: boolean;
  /** Given to the person asking, by name. */ given: boolean;
};

export type Folder = Access & {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
  /** The latest change to it or to anything in it that this person can open. */ updatedAt: number;
  /** Nothing is above it, which makes it a project. `parentId` cannot tell: it is also null for a folder shared out of a project this person cannot open. */ root: boolean;
};
type Nested = { id: string; parentId: string | null };
export const MAX_FOLDER_DEPTH = 8;
/** The folder and everything it sits in, outermost first. */
export function folderPath<F extends Nested>(folders: F[], id: string | null): F[] {
  const out: F[] = [];
  for (
    let f = folders.find((x) => x.id === id);
    f && !out.includes(f);
    f = folders.find((x) => x.id === f!.parentId)
  )
    out.unshift(f);
  return out;
}
/** Levels a folder takes up, counting its deepest subfolder. */
export const folderHeight = (folders: Nested[], id: string): number =>
  1 + Math.max(0, ...folders.filter((f) => f.parentId === id).map((f) => folderHeight(folders, f.id)));

export type Usage = { meetings: number; seconds: number; bytes: number };

/** The lists in the library that are not folders. */
export const VIEWS = ["recent", "starred", "mine", "shared", "trash"] as const;
export type View = (typeof VIEWS)[number];
/** Who can open one folder or record. `inherited` people get in through a folder above it. */
export type Sharing = {
  everyone: Level;
  /** The most `everyone` can have here, because of the folders above. */ ceiling: Level;
  ownerId: string | null;
  people: { id: string; level: Level; inherited: boolean }[];
};
