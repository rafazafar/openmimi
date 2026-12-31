import { type Folder, folderPath } from "../../shared/library";
import { T } from "../prefs";

/** The most everyone can do in a place, counting the folders above it. */
export const openness = (all: Folder[], id: string | null) =>
  Math.min(2, ...folderPath(all, id).map((f) => f.everyone));
/** The project that something would come under when it moves, unless it is in there already. Its members can open all that is in it. */
export const joins = (all: Folder[], from: string | null | undefined, to: string | null | undefined) => {
  const p = to ? folderPath(all, to)[0] : undefined;
  return p && p.id !== (from ? folderPath(all, from)[0]?.id : null) ? p : undefined;
};
export const membersOf = (p: Folder) =>
  T(
    `Members of “${p.name}” will be able to open it.`,
    `「${p.name}」のメンバーがアクセスできるようになります。`,
  );
export const becomesFolder = () =>
  T(
    "The project becomes a folder there. Its brief, terms and project knowledge are deleted.",
    "移動先ではフォルダになります。プロジェクトの概要、用語、ナレッジは削除されます。",
  );
