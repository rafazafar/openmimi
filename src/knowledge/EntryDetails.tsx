import type { ReactNode } from "react";
import type { Entry, Fact, Kind, Version } from "../../shared/knowledge";
import { clock } from "../../shared/transcript";
import { daysUntil, dayStart, isWork } from "../knowledgeOrder";
import { NameAvatar } from "../people";
import { T, TT } from "../prefs";
import { Icon, Link, type IconName } from "../ui";
import { WORK_STYLE, dateLabel, workState, relativeDate, isReference } from "./entries";

export function EntryChanges({ entry, lastVisit }: { entry: Entry; lastVisit: number }) {
  if (!lastVisit || entry.at <= lastVisit) return null;
  const before = entry.history.filter((version) => version.at <= lastVisit).sort((a, b) => b.at - a.at)[0];
  if (!before) return null;
  const status = (fact: Fact) =>
    fact.status === "resolved"
      ? T("Done", "完了")
      : fact.status === "proposed"
        ? T("Tentative", "未確定")
        : TT(WORK_STYLE[fact.progress ?? "active"].label);
  const rows = [
    {
      label: T("Due date", "期限"),
      old: before.due && dateLabel(before.due),
      now: entry.due && dateLabel(entry.due),
    },
    { label: T("Owner", "担当者"), old: before.owner, now: entry.owner },
    { label: T("Status", "状態"), old: status(before), now: status(entry) },
    { label: T("Title", "タイトル"), old: before.title, now: entry.title },
  ].filter((row) => row.old !== row.now);
  const detailsChanged =
    before.detail !== entry.detail ||
    before.pronunciation !== entry.pronunciation ||
    (before.aliases ?? []).join("\n") !== (entry.aliases ?? []).join("\n");
  if (!rows.length && !detailsChanged) return null;
  const first = rows[0];
  return (
    <details className="knowledge-change">
      <summary>
        <Icon n="right" size={12} />
        {first ? (
          <>
            <span>{first.label}</span>
            <span className="knowledge-change-values">
              <span>
                <span className="sr">{T("Previous value", "前の内容")}</span>
                {first.old || T("None", "なし")}
              </span>
              <Icon n="arrow" size={12} />
              <span>
                <span className="sr">{T("Current value", "現在の内容")}</span>
                {first.now || T("None", "なし")}
              </span>
            </span>
          </>
        ) : (
          T("Details changed", "詳細を変更")
        )}
      </summary>
      <dl>
        {[
          ...rows,
          ...(before.detail !== entry.detail
            ? [{ label: T("Details", "詳細"), old: before.detail, now: entry.detail }]
            : []),
          ...(before.pronunciation !== entry.pronunciation
            ? [{ label: T("Pronunciation", "読み方"), old: before.pronunciation, now: entry.pronunciation }]
            : []),
          ...((before.aliases ?? []).join("\n") !== (entry.aliases ?? []).join("\n")
            ? [
                {
                  label: T("Aliases", "別名"),
                  old: before.aliases?.join(", "),
                  now: entry.aliases?.join(", "),
                },
              ]
            : []),
        ].map((row) => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd>
              <span className="sr">{T("Previous value", "前の内容")}</span>
              {row.old || T("None", "なし")}
            </dd>
            <dd>
              <span className="sr">{T("Current value", "現在の内容")}</span>
              {row.now || T("None", "なし")}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function MentionDate({ entry, compact = false }: { entry: Entry; compact?: boolean }) {
  const mentioned = Math.max(
    entry.lastMentionedAt ?? 0,
    entry.source?.recordedAt ?? 0,
    entry.pending?.source?.recordedAt ?? 0,
    entry.proposal?.source?.recordedAt ?? 0,
    ...entry.history.map((v) => v.source?.recordedAt ?? 0),
  );
  // An imported entry's processing time can be years after the meeting.
  if (!mentioned && entry.source) return null;
  const day = new Date(dayStart(new Date(mentioned || entry.at))).toISOString().slice(0, 10);
  const date = dateLabel(day);
  const label = mentioned
    ? T(`Last mentioned ${date}`, `最終言及日：${date}`)
    : entry.history.length
      ? T(`Edited ${date}`, `編集日：${date}`)
      : T(`Added ${date}`, `追加日：${date}`);
  return (
    <time dateTime={day} title={compact ? label : undefined}>
      {compact ? date : label}
    </time>
  );
}

export function FactMeta({ fact, entry }: { fact: Fact; entry?: Entry }) {
  if (!entry && !fact.owner && !fact.due && fact.status === "open") return null;
  return (
    <span className="knowledge-meta">
      {fact.owner && <span>{fact.owner}</span>}
      {fact.due ? (
        <time dateTime={fact.due}>{dateLabel(fact.due)}</time>
      ) : (
        entry && <MentionDate entry={entry} />
      )}
      {fact.status === "resolved" && <span>{T("Resolved", "解決済み")}</span>}
      {fact.status === "proposed" && <span>{T("Tentative", "未確定")}</span>}
    </span>
  );
}

export function EntryLine({
  entry,
  current,
  today,
  ownerName,
  changed,
  children,
}: {
  entry: Entry;
  current: Fact;
  today: number;
  ownerName: string | undefined;
  changed: boolean;
  children: ReactNode;
}) {
  const kind = entry.kind;
  const state = isWork(kind) ? workState(entry, today) : null;
  const style = state && WORK_STYLE[state];
  const toneIcon: Partial<Record<Kind, IconName>> = {
    decision: "check",
    risk: "alert",
    question: "help",
    term: "book",
  };
  const decision = kind === "decision" && entry.status !== "proposed" && !entry.pending;
  const icon = kind === "decision" && !decision ? "clock" : toneIcon[kind];
  const recordedAt = entry.source?.recordedAt;
  const date = new Date(recordedAt ?? entry.at);
  const decisionDate = date.toLocaleDateString(T("en-US", "ja-JP"), { dateStyle: "medium" });
  const dated = state && current.due;
  const days = dated ? daysUntil(current.due, today) : null;
  const dueTone =
    days === null
      ? undefined
      : state === "done" || state === "tentative"
        ? state
        : days < 0
          ? "overdue"
          : days <= 3
            ? "soon"
            : null;
  const visibleState = state === "waiting" || state === "blocked" || state === "tentative";
  return (
    <div className={state ? "knowledge-entry-line knowledge-workline" : "knowledge-entry-line"}>
      {(style || icon || kind === "person") && (
        <span
          className="knowledge-entry-mark"
          data-tone={state ?? (kind === "decision" && !decision ? "tentative" : kind)}
          title={style ? TT(style.label) : undefined}
        >
          {style ? (
            <>
              <Icon n={style.icon} size={16} />
              {!visibleState && <span className="sr">{TT(style.label)}</span>}
            </>
          ) : icon ? (
            <Icon n={icon} size={16} />
          ) : (
            <NameAvatar name={entry.title} />
          )}
        </span>
      )}
      <span className="knowledge-title">
        {entry.title}
        {changed && (
          <span
            className="knowledge-change-dot"
            title={T("Changed since last visit", "前回の表示以降に変更")}
          >
            <span className="sr">{T("Changed since last visit", "前回の表示以降に変更")}</span>
          </span>
        )}
        {visibleState && (
          <small className="knowledge-work-label" data-tone={state}>
            {TT(WORK_STYLE[state].label)}
          </small>
        )}
      </span>
      {!!state && (
        <span className="knowledge-work-owner" title={ownerName ?? (current.owner || undefined)}>
          {current.owner && (
            <>
              {ownerName && <NameAvatar name={ownerName} size={20} />}
              <span>{current.owner}</span>
            </>
          )}
        </span>
      )}
      {!!state && (
        <span className="knowledge-work-date" data-tone={dated ? (dueTone ?? undefined) : undefined}>
          {dated ? (
            <time dateTime={current.due} title={dateLabel(current.due)}>
              {state === "done" || state === "tentative"
                ? dateLabel(current.due)
                : relativeDate(current.due, today)}
            </time>
          ) : (
            <MentionDate entry={entry} />
          )}
        </span>
      )}
      {decision && (
        <time
          className="knowledge-decision-date"
          dateTime={new Date(dayStart(date)).toISOString().slice(0, 10)}
        >
          {recordedAt ? decisionDate : T(`Added ${decisionDate}`, `追加：${decisionDate}`)}
        </time>
      )}
      {!state && !decision && !isReference(kind) && <FactMeta fact={current} entry={entry} />}
      <div className="knowledge-entry-tools">{children}</div>
    </div>
  );
}

export function Evidence({
  version,
  project,
  entry,
  compact = false,
}: {
  version: Version;
  project: string;
  entry: string;
  compact?: boolean;
}) {
  const { source } = version;
  if (!source) return null;
  const time = clock(source.start),
    label = T(`Source: ${source.name}, ${time}`, `出典：${source.name}、${time}`);
  const link = (
    <Link
      className={compact ? "knowledge-source" : "link knowledge-evidence-link"}
      aria-label={label}
      title={label}
      to={`/m/${encodeURIComponent(source.meeting)}?${new URLSearchParams({ knowledge: project, entry })}#t=${source.start}`}
      onClick={(e) => {
        if (
          e.button !== 0 ||
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.altKey ||
          location.pathname.startsWith("/m/")
        )
          return;
        history.replaceState(history.state, "", `#${new URLSearchParams({ entry })}`);
      }}
    >
      {compact ? <Icon n="link" size={14} /> : `${source.name} · ${time}`}
    </Link>
  );
  if (compact) return link;
  return (
    <div className="knowledge-evidence">
      {source.quote && <blockquote>{source.quote}</blockquote>}
      {link}
    </div>
  );
}
