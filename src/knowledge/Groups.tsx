import { SearchInput } from "../SearchInput";
import { type ReactNode, useId, useState } from "react";
import type { Entry } from "../../shared/knowledge";
import { activityDate, conflict, olderEntry } from "../knowledgeOrder";
import { fold, searchable } from "../knowledgeTopics";
import { T, TT } from "../prefs";
import { type WorkState, tentative, WORK_STYLE } from "./entries";

type Group = { label: string; entries: Entry[]; search?: string; anchor?: string; filter?: WorkState };
export function organize(entries: Entry[]) {
  const byName = (a: Entry, b: Entry) => a.title.localeCompare(b.title, T("en", "ja"));
  const recent = (a: Entry, b: Entry) => activityDate(b) - activityDate(a);
  const overview = entries.filter((entry) => entry.kind === "overview").sort(recent)[0];
  const work: Group[] = [
    {
      label: T("Actions and deadlines", "対応事項と期限"),
      anchor: "knowledge-actions",
      entries: entries.filter((e) => e.kind === "action" || e.kind === "deadline"),
    },
    {
      label: T("Decisions", "決定事項"),
      entries: entries.filter((e) => e.kind === "decision" && !tentative(e) && !conflict(e)),
    },
    {
      label: T("Scope", "対象範囲"),
      entries: entries.filter((e) => e.kind === "scope" && !tentative(e) && !conflict(e)),
    },
    {
      label: T("Proposals", "提案"),
      entries: entries.filter(
        (e) => (e.kind === "decision" || e.kind === "scope") && tentative(e) && !conflict(e),
      ),
    },
    {
      label: T("Conflicting entries", "記録の不一致"),
      entries: entries.filter((e) => (e.kind === "decision" || e.kind === "scope") && conflict(e)),
    },
    {
      label: T("Earlier updates", "過去の状況"),
      entries: entries.filter((e) => e.kind === "overview" && e !== overview),
    },
    {
      label: T("Risks", "リスク"),
      anchor: "knowledge-risks",
      entries: entries.filter((e) => e.kind === "risk"),
    },
    {
      label: T("Open questions", "確認事項"),
      entries: entries.filter((e) => e.kind === "question"),
    },
  ];
  const context: Group[] = [
    {
      label: T("People", "関係者"),
      entries: entries.filter((e) => e.kind === "person").sort(byName),
      search: T("Find people", "関係者を検索"),
    },
    {
      label: T("Glossary", "用語集"),
      entries: entries.filter((e) => e.kind === "term").sort(byName),
      search: T("Find terms", "用語を検索"),
    },
  ];
  return {
    overview,
    work: work.filter((group) => group.entries.length),
    context: context.filter((group) => group.entries.length),
  };
}

export function GroupSection({
  group,
  render,
  controls,
  foldOlder,
}: {
  group: Group;
  foldOlder?: number;
  render: (entry: Entry) => ReactNode;
  controls?: ReactNode;
}) {
  const id = useId(),
    [query, setQuery] = useState(""),
    [limit, setLimit] = useState(10);
  const keyword = fold(query);
  const matches = keyword
    ? group.entries.filter((entry) => searchable(entry).includes(keyword))
    : group.entries;
  const entries: Entry[] = [],
    older: Entry[] = [];
  for (const e of matches) {
    if (foldOlder !== undefined && olderEntry(e, foldOlder)) older.push(e);
    else entries.push(e);
  }
  return (
    <section
      className="knowledge-section"
      aria-labelledby={id}
      id={group.anchor}
      tabIndex={group.anchor ? -1 : undefined}
    >
      <header className="knowledge-section-head">
        <h2 id={id}>
          {group.label}
          {group.filter && (
            <small className="knowledge-filter-caption"> · {TT(WORK_STYLE[group.filter].label)}</small>
          )}
        </h2>
        {controls}
        {group.search && group.entries.length >= 10 && (
          <SearchInput
            plain

            label={group.search}

            value={query}
            onChange={setQuery}
          />
        )}
      </header>
      <ul>{entries.slice(0, limit).map(render)}</ul>
      {entries.length > limit && (
        <button className="link knowledge-more" type="button" onClick={() => setLimit(limit + 10)}>
          {T(
            `Show more (${entries.length - limit} remaining)`,
            `さらに表示（残り ${entries.length - limit} 件）`,
          )}
        </button>
      )}
      {older.length > 0 && (
        <details className="knowledge-archive knowledge-older">
          <summary>
            {T("Older entries", "以前の項目")} ({older.length})
          </summary>
          <ul>{older.map(render)}</ul>
        </details>
      )}
      {matches.length === 0 && (
        <p className="hint" role="status">
          {T("No matches.", "一致する項目がありません。")}
        </p>
      )}
    </section>
  );
}
