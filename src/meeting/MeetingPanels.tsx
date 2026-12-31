import type { ReactNode } from "react";
import { AskPanel } from "../Ask";
import { InsightsPanel } from "../Insights";
import { BookmarksPanel, CommentsPanel, type Target, type Kinds } from "../Notes";
import { T } from "../prefs";
import { Icon, IconButton, type IconName } from "../ui";
import type { MeetingState } from "./useMeeting";

/** What is open next to the transcript. The minutes move in with the transcript when something else takes their place. */
type Panel = "ask" | "marks" | "comments" | "insights";
export type Side = "minutes" | Panel | null;
export const PANELS = (): [Panel, IconName, string][] => [
  ["ask", "spark", T("Ask AI", "AIに質問")],
  ["marks", "mark", T("Bookmarks", "ブックマーク")],
  ["comments", "comment", T("Comments", "コメント")],
  ["insights", "pie", T("Insights", "分析")],
];

export type PanelProps = { side: Side; setSide: (value: Side) => void };

export function PanelRail({ side, setSide }: PanelProps) {
  return (
    <div className="rail" role="toolbar" aria-orientation="vertical" aria-label={T("Panels", "パネル")}>
      {PANELS().map(([k, icon, label]) => (
        <IconButton
          key={k}
          icon={icon}
          label={label}
          aria-pressed={side === k}
          onClick={() => setSide(side === k ? "minutes" : k)}
        />
      ))}
    </div>
  );
}

export function MeetingPanels({
  meeting,
  side,
  setSide,
  visit,
  kinds,
  target,
  setTarget,
  fresh,
  speakers,
}: PanelProps & {
  meeting: MeetingState;
  visit: (at: number) => void;
  kinds: Kinds;
  target: Target;
  setTarget: (target: Target) => void;
  fresh: string | null;
  speakers: string[];
}) {
  const { m, edits, settled, change } = meeting;
  const panel = PANELS().find(([k]) => k === side);
  if (!panel || !m) return null;
  const shut = () => setSide("minutes"),
    tone = (s: string) => speakers.indexOf(s) % 6;
  const panelHead = (more?: ReactNode) => (
    <header>
      <Icon n={panel[1]} />
      <h2>{panel[2]}</h2>
      {more}
      <IconButton icon="x" label={T("Close", "閉じる")} onClick={shut} />
    </header>
  );
  return (
    <aside className="side-panel" aria-label={panel[2]}>
      {side === "ask" ? <AskPanel m={m} onSeek={visit} tools={panelHead} /> : panelHead()}
      {side === "marks" && (
        <BookmarksPanel
          m={m}
          kinds={kinds}
          edits={Boolean(edits)}
          focus={fresh}
          onSeek={visit}
          run={change}
        />
      )}
      {side === "comments" && (
        <CommentsPanel m={m} target={target} onTarget={setTarget} onSeek={visit} run={change} />
      )}
      {side === "insights" && (
        <InsightsPanel m={m} tone={tone} edits={Boolean(settled)} onSeek={visit} run={change} />
      )}
    </aside>
  );
}
