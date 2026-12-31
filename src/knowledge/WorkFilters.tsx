import type { KnowledgeSort } from "../knowledgeOrder";
import { T, TT } from "../prefs";
import { Icon, Menu } from "../ui";
import { type WorkFilter, WORK_STYLE } from "./entries";

export function KnowledgeSortMenu({
  sort,
  change,
}: {
  sort: KnowledgeSort;
  change: (sort: KnowledgeSort) => void;
}) {
  const labels = {
    urgency: T("Urgency", "緊急度順"),
    recent: T("Most recent", "更新が新しい順"),
    deadline: T("Deadline", "期限が早い順"),
  };
  const label = T("Sort by", "並び順");
  return (
    <Menu
      label={label}
      items={(["urgency", "recent", "deadline"] as const).map((key) => ({
        label: labels[key],
        on: sort === key,
        run: () => change(key),
      }))}
    >
      <button type="button" className="knowledge-sort" aria-label={label + " " + labels[sort]}>
        {labels[sort]} <Icon n="down" size={14} />
      </button>
    </Menu>
  );
}

export function WorkFilters({
  counts,
  selected,
  change,
}: {
  counts: { state: WorkFilter; count: number }[];
  selected: WorkFilter | undefined;
  change: (state: WorkFilter | undefined) => void;
}) {
  if (!counts.length) return null;
  const hint = selected
    ? T(
        `Filtered by ${TT(WORK_STYLE[selected].label)}. Select again to clear.`,
        `「${TT(WORK_STYLE[selected].label)}」で絞り込み中です。再度選ぶと解除します。`,
      )
    : T("Select a count to see the entries.", "件数を選択すると項目を表示します。");
  return (
    <div
      className="knowledge-filters"
      role="group"
      aria-label={T("Action and risk filters", "対応事項とリスクの絞り込み")}
    >
      {counts.map(({ state, count }) => (
        <button
          type="button"
          className="knowledge-filter"
          data-tone={state}
          key={state}
          aria-pressed={selected === state}
          aria-controls="knowledge-results"
          title={
            state === "soon" ? T("Due today or in the next three days", "今日から3日後までが期限") : undefined
          }
          onClick={() => change(selected === state ? undefined : state)}
        >
          <Icon n={WORK_STYLE[state].icon} size={14} />
          {TT(WORK_STYLE[state].label)} <b>{count}</b>
        </button>
      ))}
      <span role="status" className="sr">
        {hint}
      </span>
    </div>
  );
}
