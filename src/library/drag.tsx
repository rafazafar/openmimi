import { Confirm } from "../Confirm";
import { type DragEvent, useState } from "react";
import { folderPath } from "../../shared/library";
import { T } from "../prefs";
import { useApp } from "../store";
import { useLibraryActions } from "./useLibraryActions";
import { becomesFolder, membersOf, openness, joins } from "./move";

const DRAG = "application/x-openmimi";
/** `from` is where each of them was. */
type Dragged = ({ folder: string } | { meetings: string[] }) & {
  from: (string | null)[];
  /** Not everyone can open it. */ hidden: boolean;
};
export const drag = (what: Dragged) => (e: DragEvent) => {
  e.dataTransfer.setData(DRAG, JSON.stringify(what));
  e.dataTransfer.effectAllowed = "move";
};
/** null is outside any project, where only records can go. undefined is a place nothing can be dropped on. */
export function useDrop(to: string | null | undefined) {
  const { move, moveFolder } = useLibraryActions(),
    { folders, show, say, session } = useApp(),
    [over, setOver] = useState(false),
    ours = (e: DragEvent) => e.dataTransfer.types.includes(DRAG);
  if (to === undefined) return { over: false, props: {} };
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (ours(e)) {
          e.preventDefault();
          setOver(true);
        }
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        if (!ours(e)) return;
        e.preventDefault();
        setOver(false);
        const d = JSON.parse(e.dataTransfer.getData(DRAG)) as Dragged;
        if ("folder" in d && d.folder === to) return;
        const all = folders ?? [],
          project = "folder" in d && all.find((f) => f.id === d.folder && f.root);
        if ("folder" in d && to === null) {
          if (!project)
            say(T("Folders stay inside a project.", "フォルダはプロジェクトの中にだけ置けます。"), true);
          return;
        }
        const run = () => void ("meetings" in d ? move(d.meetings, to) : moveFolder(d.folder, to));
        if (project) {
          show(
            <Confirm
              title={T(
                `Move “${project.name}” into another project?`,
                `「${project.name}」を別のプロジェクトの中に移動しますか？`,
              )}
              action={T("Move", "移動")}
              plain
              onYes={run}
            >
              {becomesFolder()}
              {session.accounts && ` ${membersOf(folderPath(all, to)[0]!)}`}
            </Confirm>,
          );
          return;
        }
        // A slip of the mouse should not show something private to everyone.
        if (openness(all, to) > Math.min(...d.from.map((id) => openness(all, id))))
          show(
            <Confirm
              title={T("Move to a more open place?", "アクセス範囲の広い場所に移動しますか？")}
              action={T("Move", "移動")}
              plain
              onYes={run}
            >
              {T(
                "More people will be able to open it there.",
                "移動先では、より多くのユーザーがアクセスできるようになります。",
              )}
            </Confirm>,
          );
        else {
          const joined =
            d.hidden || d.from.some((id) => openness(all, id) === 0)
              ? d.from.map((id) => joins(all, id, to)).find(Boolean)
              : undefined;
          if (joined && session.accounts)
            show(
              <Confirm
                title={T(`Move to “${joined.name}”?`, `「${joined.name}」に移動しますか？`)}
                action={T("Move", "移動")}
                plain
                onYes={run}
              >
                {membersOf(joined)}
              </Confirm>,
            );
          else run();
        }
      },
    },
  };
}
