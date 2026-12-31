import { kindLabel } from "./kinds";
import { SearchInput } from "../SearchInput";
import { type ReactNode, useState } from "react";
import { kinds, type Entry } from "../../shared/knowledge";
import { conflict, daysUntil, hasDeadline, isWork, olderEntry } from "../knowledgeOrder";
import { fold, searchable } from "../knowledgeTopics";
import { T, TT } from "../prefs";
import { Icon, Select } from "../ui";
import { relativeDate, WORK_STYLE, complete, tentative, workState, changeTime } from "./entries";
import { organize, GroupSection } from "./Groups";
import { MentionDate } from "./EntryDetails";

export function TopicSignal({ entry, today }: { entry: Entry; today: number }) {
  if (isWork(entry.kind) && hasDeadline(entry)) {
    const days = daysUntil(entry.due, today);
    if (days <= 3 && days >= -14)
      return <small data-tone={days < 0 ? "overdue" : "soon"}>{relativeDate(entry.due, today)}</small>;
  }
  if (entry.progress === "blocked" && !olderEntry(entry, today))
    return <small data-tone="blocked">{TT(WORK_STYLE.blocked.label)}</small>;
  return null;
}

export function Explorer({
  render,
  cleanup,
  entries,
  open,
  lastVisit,
  today,
}: {
  entries: Entry[];
  open: (entry: Entry) => void;
  render: (entry: Entry) => ReactNode;
  cleanup: (entries: Entry[]) => ReactNode;
  lastVisit: number;
  today: number;
}) {
  const [query, setQuery] = useState(""),
    [kind, setKind] = useState(""),
    [status, setStatus] = useState("current"),
    [owner, setOwner] = useState(""),
    [month, setMonth] = useState(""),
    [grouped, setGrouped] = useState(false),
    [limit, setLimit] = useState(25);
  const options = (values: string[]) =>
    [...new Set(values.filter(Boolean))].sort().map((v) => [v, v] as const);
  const period = (entry: Entry) => {
    const date = new Date(entry.source?.recordedAt ?? entry.at);
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
  };
  const keyword = fold(query);
  const matches = entries.filter(
    (e) =>
      (!kind || e.kind === kind) &&
      (!owner || e.owner === owner) &&
      (!month || period(e) === month) &&
      (!status ||
        (status === "current"
          ? !complete(e)
          : status === "conflict"
            ? conflict(e)
            : status === "tentative"
              ? tentative(e) || e.proposal || e.pending?.status === "proposed"
              : e.status === "resolved" && !conflict(e))) &&
      (!keyword || searchable(e).includes(keyword)),
  );
  const topic = keyword && grouped && matches.length ? organize(matches) : null;
  const labels = {
    search: T("Search knowledge", "ナレッジを検索"),
    kind: T("All types", "すべての種類"),
    status: T("All statuses", "すべての状態"),
    owner: T("All owners", "すべての担当者"),
    month: T("Recorded or added", "記録月・追加月"),
  };
  return (
    <section className="knowledge-explorer" aria-label={T("Explorer", "一覧")}>
      <div className="knowledge-query" onChange={() => setLimit(25)}>
        <label>
          <Icon n="search" size={18} />
          <SearchInput
            plain

            label={labels.search}
            placeholder={T("Search titles, details and owners", "タイトル、内容、担当者を検索")}
            value={query}
            onChange={setQuery}
          />
        </label>
        <Select<string>
          aria-label={labels.kind}
          value={kind}
          onChange={setKind}
          options={[
            ["", labels.kind],
            ...kinds.filter((k) => entries.some((e) => e.kind === k)).map((k) => [k, kindLabel(k)] as const),
          ]}
        />
        <Select<string>
          aria-label={labels.status}
          value={status}
          onChange={setStatus}
          options={[
            ["current", T("Current", "現在の項目")],
            ["", labels.status],
            ["tentative", T("Tentative", "未確定")],
            ["conflict", T("Conflicting entries", "記録の不一致")],
            ["resolved", T("Resolved", "解決済み")],
          ]}
        />
        <Select<string>
          aria-label={labels.owner}
          value={owner}
          onChange={setOwner}
          options={[["", labels.owner], ...options(entries.map((e) => e.owner))]}
        />
        <Select<string>
          aria-label={labels.month}
          value={month}
          onChange={setMonth}
          options={[["", T("All months", "すべての月")], ...options(entries.map(period)).reverse()]}
        />
      </div>
      <div className="knowledge-section-head">
        <span role="status" className="meta">
          {matches.length
            ? T(
                `${matches.length} of ${entries.length} entries`,
                `${entries.length} 件中 ${matches.length} 件`,
              )
            : T("No matches.", "一致する項目がありません。")}
        </span>
        {cleanup(matches)}
        {keyword && matches.length > 0 && (
          <button className="link" type="button" onClick={() => setGrouped(!grouped)}>
            {topic ? T("List results", "一覧に戻る") : T("View as topic", "トピックとして表示")}
          </button>
        )}
        {(query || owner || kind || month || status !== "current") && (
          <button
            type="button"
            className="link"
            onClick={() => {
              setQuery("");
              setOwner("");
              setKind("");
              setMonth("");
              setStatus("current");
              setLimit(25);
              setGrouped(false);
            }}
          >
            {T("Clear filters", "絞り込みを解除")}
          </button>
        )}
      </div>
      {topic ? (
        <div className="knowledge-column" key={keyword}>
          {topic.overview && (
            <GroupSection
              group={{ label: T("Project update", "プロジェクトの状況"), entries: [topic.overview] }}
              render={render}
            />
          )}
          {[...topic.work, ...topic.context].map((group) => (
            <GroupSection key={group.label} group={group} render={render} />
          ))}
        </div>
      ) : (
        <ul>
          {matches.slice(0, limit).map((e) => {
            const state = isWork(e.kind) ? workState(e, today) : null;
            const note = conflict(e)
              ? T("Conflict", "不一致")
              : tentative(e)
                ? T("Tentative", "未確定")
                : e.proposal || e.pending?.status === "proposed"
                  ? T("Proposed change", "変更案")
                  : e.status === "resolved"
                    ? T("Resolved", "解決済み")
                    : state && state !== "active"
                      ? TT(WORK_STYLE[state].label)
                      : "";
            const dated = state && state !== "done" && hasDeadline(e);
            const older = olderEntry(e, today);
            return (
              <li key={e.id}>
                <button className="knowledge-result" type="button" onClick={() => open(e)}>
                  <small>{kindLabel(e.kind)}</small>
                  <span>
                    {e.title}
                    {lastVisit > 0 && changeTime(e) > lastVisit && (
                      <i
                        className="knowledge-change-dot"
                        title={T("Changed since last visit", "前回の表示以降に変更")}
                      />
                    )}
                    {note && state !== "soon" && state !== "overdue" && <small>{note}</small>}
                    {dated && <small>{relativeDate(e.due, today)}</small>}
                    {older && <small className="knowledge-older">{T("Older", "以前の項目")}</small>}
                  </span>
                  <small>{e.owner}</small>
                  <small>
                    <MentionDate entry={e} compact />
                  </small>
                  <Icon n="right" size={15} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!topic && matches.length > limit && (
        <button className="button" type="button" onClick={() => setLimit(limit + 25)}>
          {T("Show more", "さらに表示")}
        </button>
      )}
    </section>
  );
}
