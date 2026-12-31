import { type ReactNode, useState } from "react";
import type { MeetingListItem } from "../../shared/meetings";
import { N, T } from "../prefs";
import { Icon, IconButton, useMedia } from "../ui";
import { useLibraryActions } from "./useLibraryActions";

export function SelectionActions({
  chosen,
  clear,
  children,
}: {
  chosen: MeetingListItem[];
  clear: () => void;
  children?: ReactNode;
}) {
  const actions = useLibraryActions(),
    compact = useMedia("(max-width: 560px)"),
    [exporting, setExporting] = useState(false),
    mayChange = chosen.every((m) => m.level === 2);
  const exportLabel = exporting
      ? T("Exporting…", "書き出し中…")
      : T("Export Markdown", "Markdown で書き出す"),
    moveLabel = T("Move", "移動"),
    deleteLabel = T("Delete", "削除");
  return (
    <div className="picked" role="toolbar" aria-label={T("Selected records", "選択した記録")}>
      {children}
      <div className="selection-count" aria-live="polite">
        <b>{N(chosen.length, "selected", "selected", compact ? "件選択" : "件を選択中")}</b>
        {!mayChange && <small>{T("View only", "閲覧のみ")}</small>}
      </div>
      <button
        className="button"
        aria-label={exportLabel}
        title={exportLabel}
        disabled={exporting || !chosen.length}
        onClick={() => {
          setExporting(true);
          void actions.downloadMarkdown(chosen).finally(() => setExporting(false));
        }}
      >
        <Icon n="download" />
        <span>{exportLabel}</span>
      </button>
      <button
        className="button"
        aria-label={moveLabel}
        title={moveLabel}
        disabled={!mayChange || !chosen.length}
        onClick={() => actions.askMove(chosen)}
      >
        <Icon n="folderMove" />
        <span>{moveLabel}</span>
      </button>
      <button
        className="button danger"
        aria-label={deleteLabel}
        title={deleteLabel}
        disabled={!mayChange || !chosen.length}
        onClick={() => actions.remove(chosen, clear)}
      >
        <Icon n="trash" />
        <span>{deleteLabel}</span>
      </button>
      <IconButton icon="x" label={T("Clear selection", "選択を解除")} onClick={clear} />
    </div>
  );
}
