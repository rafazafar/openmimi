import { folderHeight, folderPath, MAX_FOLDER_DEPTH } from "../../shared/library";
import { folderLevel, type Reach } from "../access";
import { bad, text } from "../http";
/** Reads where something should go: null is outside any project, undefined leaves it alone. */
export const parent = (v: unknown) => (v === undefined || v === null ? v : text(v, "Folder", 80));

export function needFolder(r: Reach, id: string, level: 1 | 2) {
  const has = folderLevel(r, id);
  if (!has) throw bad("That project or folder no longer exists.", 404);
  if (has < level) throw bad("You can view this project or folder but not change it.", 403);
}
export function checkPlace(r: Reach, to: string | null, moving?: string) {
  if (to === null) return;
  needFolder(r, to, 2);
  const all = [...r.rows.values()],
    path = folderPath(all, to);
  if (moving && path.some((f) => f.id === moving)) throw bad("A folder cannot be moved into itself.");
  if (path.length + (moving ? folderHeight(all, moving) : 1) > MAX_FOLDER_DEPTH)
    throw bad(`Folders can go ${MAX_FOLDER_DEPTH} levels deep.`);
}

/** Moving something can open it to the whole workspace. Only its owner may do that, or for something without one, whoever owns a folder it was in. */
export function checkOpening(
  r: Reach,
  it: { ownerId: string | null; everyone: number; from: string | null },
  to: string | null,
) {
  const all = [...r.rows.values()],
    at = (folder: string | null) =>
      Math.min(it.everyone, folder === null ? 2 : (r.places.get(folder)?.everyone ?? 0));
  if (
    at(to) > at(it.from) &&
    it.ownerId !== r.user.id &&
    !(it.ownerId === null && folderPath(all, it.from).some((f) => f.ownerId === r.user.id))
  )
    throw bad("Only the owner can move this to a place where more people can open it.", 403);
}
