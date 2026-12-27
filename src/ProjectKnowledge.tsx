import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  canPauseEntry,
  kinds,
  type Command,
  type Entry,
  type Fact,
  type Kind,
  type Knowledge,
  type Version,
} from "../shared/knowledge";
import type { Folder } from "../shared/library";
import { clock } from "../shared/transcript";
import { knowledgeApi } from "./api/knowledge";
import { ApiError } from "./api/transport";
import { KnowledgeCleanup } from "./KnowledgeCleanup";
import {
  activityDate,
  conflict,
  DAY_MS,
  daysUntil,
  dayStart,
  hasDeadline,
  isWork,
  knowledgeOrder,
  olderEntry,
  type KnowledgeSort,
} from "./knowledgeOrder";
import { fold, knowledgeTopics, searchable } from "./knowledgeTopics";
import { NameAvatar } from "./people";
import { message, T, TT, when } from "./prefs";
import { ReferenceFields } from "./ReferenceFields";
import { useApp } from "./store";
import { Dialog, Icon, IconButton, Link, Menu, Select, type IconName, type MenuItem } from "./ui";

const KIND_NAMES: Record<Kind, [string, string]> = {
  action: ["Action", "対応事項"],
  deadline: ["Deadline", "期限"],
  decision: ["Decision", "決定事項"],
  question: ["Question", "確認事項"],
  person: ["Person", "関係者"],
  term: ["Term", "用語"],
  risk: ["Risk", "リスク"],
  scope: ["Scope", "対象範囲"],
  overview: ["Project update", "プロジェクトの状況"],
};

const EMPTY_FACT: Fact = { kind: "action", title: "", detail: "", owner: "", due: "", status: "open" };
const dateLabel = (due: string) =>
  new Date(due + "T00:00:00Z").toLocaleDateString(T("en-US", "ja-JP"), {
    dateStyle: "medium",
    timeZone: "UTC",
  });
const isReference = (kind: Kind) => kind === "person" || kind === "term";
const parked = (entry: Entry, today: number) =>
  entry.pausedAt !== undefined || (!!entry.deferredUntil && Date.parse(entry.deferredUntil) > today);
const relativeDate = (due: string, today: number) => {
  const days = daysUntil(due, today);
  if (days < 0) return T(`${-days} ${days === -1 ? "day" : "days"} overdue`, `${-days} 日超過`);
  if (days === 0) return T("Today", "今日");
  if (days === 1) return T("Tomorrow", "明日");
  if (days > 7) {
    const date = new Date(due + "T00:00:00Z");
    return date.toLocaleDateString(T("en-US", "ja-JP"), {
      month: "short",
      day: "numeric",
      year: date.getUTCFullYear() === new Date(today).getUTCFullYear() ? undefined : "numeric",
      timeZone: "UTC",
    });
  }
  return T(`In ${days} days`, `${days} 日後`);
};
const nameKey = (name: string) => name.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
function ownerLookup(entries: Entry[]) {
  const full = new Map<string, Entry | null>(),
    other = new Map<string, Entry | null>();
  const add = (index: Map<string, Entry | null>, name: string, person: Entry) => {
    const key = nameKey(name);
    if (!key) return;
    const existing = index.get(key);
    index.set(key, existing === undefined || existing === person ? person : null);
  };
  for (const entry of entries) {
    if (entry.kind !== "person") continue;
    add(full, entry.title, entry);
    const [first, ...rest] = nameKey(entry.title).split(" ");
    if (first && rest.length) add(other, first, entry);
    for (const alias of entry.aliases ?? []) add(other, alias, entry);
  }
  return (owner: string) => {
    const key = nameKey(owner);
    const match = full.has(key) ? full.get(key) : other.get(key);
    return match === null ? undefined : (match?.title ?? owner);
  };
}
const workStates = ["overdue", "soon", "active", "waiting", "tentative", "blocked", "done"] as const;
type WorkState = (typeof workStates)[number];
type WorkFilter = WorkState | "risk";
const WORK_STYLE: Record<WorkFilter, { label: [string, string]; icon: IconName }> = {
  overdue: { label: ["Overdue", "期限超過"], icon: "alert" },
  soon: { label: ["Due soon", "期限間近"], icon: "clock" },
  active: { label: ["Active", "対応中"], icon: "target" },
  waiting: { label: ["Waiting", "待機中"], icon: "pause" },
  tentative: { label: ["Tentative", "未確定"], icon: "clock" },
  blocked: { label: ["Blocked", "対応不可"], icon: "stop" },
  risk: { label: ["Risks", "リスク"], icon: "alert" },
  done: { label: ["Done", "完了"], icon: "check" },
};
const workState = (entry: Entry, today: number): WorkState => {
  const pending = entry.pending?.status === "proposed" ? undefined : entry.pending;
  if (entry.status === "resolved" && !pending) return "done";
  if (entry.status === "proposed") return "tentative";
  if (entry.progress && (!pending || pending.progress === entry.progress)) return entry.progress;
  if (entry.due && (!pending || pending.due === entry.due)) {
    const days = daysUntil(entry.due, today);
    if (days < 0) return "overdue";
    if (days <= 3) return "soon";
  }
  return "active";
};
const workMatches = (entry: Entry, state: WorkState, today: number) => {
  const current = workState(entry, today);
  if (state === "overdue" || state === "soon") {
    if (!hasDeadline(entry) || current === "done") return false;
    const days = daysUntil(entry.due, today);
    return state === "overdue" ? days < 0 : days >= 0 && days <= 3;
  }
  return current === state;
};
const changeTime = (entry: Entry) =>
  Math.max(entry.at, entry.pending?.at ?? 0, entry.proposal?.at ?? 0, entry.lastMentionedAt ?? 0);

function EntryChanges({ entry, lastVisit }: { entry: Entry; lastVisit: number }) {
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

type Change = (command: Command) => Promise<void>;
const entryElementId = (id: string) => `knowledge-entry-${encodeURIComponent(id)}`;
function focusEntry(id: string) {
  const target = document.getElementById(entryElementId(id));
  if (!target) return false;
  const archive = target.closest<HTMLDetailsElement>(".knowledge-archive");
  const conflict = target.querySelector<HTMLDetailsElement>(".knowledge-conflict");
  if (archive) archive.open = true;
  if (conflict) conflict.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });
  return true;
}

function MentionDate({ entry, compact = false }: { entry: Entry; compact?: boolean }) {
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

function FactMeta({ fact, entry }: { fact: Fact; entry?: Entry }) {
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

function EntryLine({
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

function Evidence({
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

function describeDifference(current: Fact, other: Fact) {
  if (current.due !== other.due)
    return {
      label: T("Different dates in the records", "記録によって期限が異なります"),
      field: "due",
      current: current.due ? dateLabel(current.due) : T("No date", "期限なし"),
      other: other.due ? dateLabel(other.due) : T("No date", "期限なし"),
    };
  if (current.owner !== other.owner)
    return {
      label: T("Different owners in the records", "記録によって担当者が異なります"),
      field: "owner",
      current: current.owner || T("No owner", "担当者なし"),
      other: other.owner || T("No owner", "担当者なし"),
    };
  if (current.status !== other.status) {
    const status = (value: Fact["status"]) =>
      value === "resolved"
        ? T("Resolved", "解決済み")
        : value === "proposed"
          ? T("Tentative", "未確定")
          : T("Open", "未完了");
    return {
      label: T("Different statuses in the records", "記録によって状態が異なります"),
      field: "status",
      current: status(current.status),
      other: status(other.status),
    };
  }
  return {
    label:
      current.title === other.title
        ? T("Different details in the records", "記録によって詳細が異なります")
        : T("Records disagree", "記録の内容が一致しません"),
    field: "title",
    current: current.title === other.title ? "" : current.title,
    other: current.title === other.title ? "" : other.title,
  };
}

function EditFact({
  entry,
  onClose,
  onSave,
}: {
  entry?: Entry;
  onClose: () => void;
  onSave: (fact: Fact) => Promise<void>;
}) {
  const [fact, setFact] = useState<Fact>(entry ?? EMPTY_FACT),
    [saving, setSaving] = useState(false),
    [problem, setProblem] = useState(""),
    statusId = useId(),
    progressId = useId(),
    kindId = useId();
  const edit = (next: Partial<Fact>) => setFact((prev) => ({ ...prev, ...next }));
  const save = async () => {
    if (saving || !fact.title.trim()) return;
    const { kind, title, detail, owner, due, status, progress, aliases, pronunciation } = fact;
    setSaving(true);
    setProblem("");
    try {
      await onSave({
        kind,
        title: title.trim(),
        detail: detail.trim(),
        owner: owner.trim(),
        due,
        status,
        ...(isWork(kind) && progress ? { progress } : {}),
        ...(isReference(kind) && aliases?.length ? { aliases } : {}),
        ...(isReference(kind) && pronunciation?.trim() ? { pronunciation: pronunciation.trim() } : {}),
      });
      onClose();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      title={entry ? T("Edit entry", "項目を編集") : T("Add entry", "項目を追加")}
      onClose={onClose}
      dismissible={!saving}
      actions={
        <>
          <button type="button" className="button" disabled={saving} onClick={onClose}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={saving || !fact.title.trim()}>
            {saving ? T("Saving…", "保存中…") : T("Save", "保存")}
          </button>
        </>
      }
      onSubmit={() => void save()}
    >
      <label className="field">
        <span>{T("Title", "タイトル")}</span>
        <input
          value={fact.title}
          maxLength={200}
          onChange={(e) => edit({ title: e.target.value })}
          required
          disabled={saving}
        />
      </label>
      <div className="knowledge-form-grid">
        <label className="field" htmlFor={kindId}>
          <span>{T("Type", "種類")}</span>
          <Select
            id={kindId}
            value={fact.kind}
            options={kinds.map((k) => [k, TT(KIND_NAMES[k])])}
            onChange={(kind) => edit({ kind })}
            disabled={saving}
          />
        </label>
        {!isReference(fact.kind) && (
          <label className="field" htmlFor={statusId}>
            <span>{T("Status", "状態")}</span>
            <Select
              id={statusId}
              value={fact.status}
              options={[
                ["open", T("Open", "未完了")],
                ["proposed", T("Tentative", "未確定")],
                ["resolved", T("Resolved", "解決済み")],
              ]}
              onChange={(status) => edit({ status })}
              disabled={saving}
            />
          </label>
        )}
        {isWork(fact.kind) && fact.status === "open" && (
          <label className="field" htmlFor={progressId}>
            <span>{T("Progress", "進行状況")}</span>
            <Select
              id={progressId}
              value={fact.progress ?? "active"}
              options={[
                ["active", TT(WORK_STYLE.active.label)],
                ["waiting", TT(WORK_STYLE.waiting.label)],
                ["blocked", TT(WORK_STYLE.blocked.label)],
              ]}
              onChange={(progress) => edit({ progress: progress === "active" ? undefined : progress })}
              disabled={saving}
            />
          </label>
        )}
        {!isReference(fact.kind) && (
          <label className="field">
            <span>{T("Owner", "担当者")}</span>
            <input
              value={fact.owner}
              maxLength={120}
              onChange={(e) => edit({ owner: e.target.value })}
              disabled={saving}
            />
          </label>
        )}
        {!isReference(fact.kind) && (
          <label className="field">
            <span>{T("Due date", "期限")}</span>
            <input
              type="date"
              value={fact.due}
              onChange={(e) => edit({ due: e.target.value })}
              disabled={saving}
            />
          </label>
        )}
      </div>
      {isReference(fact.kind) && <ReferenceFields fact={fact} edit={edit} disabled={saving} />}
      <label className="field">
        <span>{T("Details", "詳細")}</span>
        <textarea
          value={fact.detail}
          rows={3}
          maxLength={1500}
          onChange={(e) => edit({ detail: e.target.value })}
          disabled={saving}
        />
      </label>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

function EntryRow({
  project,
  entry,
  editable,
  busy,
  change,
  onEdit,
  today,
  lastVisit,
  ownerTitle,
}: {
  project: string;
  entry: Entry;
  editable: boolean;
  busy: boolean;
  change: Change;
  onEdit: () => void;
  today: number;
  lastVisit: number;
  ownerTitle: (owner: string) => string | undefined;
}) {
  const { id, title, locked, dismissed } = entry;
  // Older stored data can still carry a tentative update as pending.
  const pending = entry.pending?.status === "proposed" ? undefined : entry.pending,
    proposal = entry.proposal ?? (entry.pending?.status === "proposed" ? entry.pending : undefined);
  const [problem, setProblem] = useState(""),
    [expanded, setExpanded] = useState(false),
    [historyOpen, showHistory] = useState(false);
  const run = async (job: () => Promise<void>) => {
    setProblem("");
    try {
      await job();
    } catch (e) {
      setProblem(message(e));
    }
  };
  const act = (op: Exclude<Extract<Command, { id: string }>["op"], "defer">) => () =>
    void run(() => change({ op, id }));
  const canManage = editable && !dismissed && isWork(entry.kind) && entry.status !== "resolved";
  const canPause = editable && canPauseEntry(entry) && !parked(entry, today);
  const defer = (days: number) => () => {
    const until = new Date(today + days * DAY_MS).toISOString().slice(0, 10);
    void run(() => change({ op: "defer", id, until }));
  };
  const menu: MenuItem[] = [
    canManage &&
      canPause && { label: T("Defer until tomorrow", "明日まで延期"), icon: "calendar", run: defer(1) },
    canManage && canPause && { label: T("Defer for a week", "1週間延期"), icon: "calendar", run: defer(7) },
    canPause && {
      label: T("Pause until mentioned", "次に話題になるまで一時停止"),
      icon: "pause",
      run: act("pause"),
    },
    editable && !dismissed && { label: T("Edit", "編集"), icon: "edit", run: onEdit },
    entry.history.length > 0 && {
      label: T("View history", "変更履歴を表示"),
      icon: "clock",
      run: () => showHistory(true),
    },
    editable &&
      !dismissed &&
      locked && {
        label: T("Allow updates from meetings", "会議の内容による更新を許可"),
        run: act("unlock"),
      },
    editable &&
      (dismissed
        ? { label: T("Restore", "元に戻す"), icon: "restore", run: act("restore") }
        : { label: T("Hide entry", "非表示にする"), icon: "x", run: act("dismiss") }),
  ];
  const markDone = () => {
    const { kind, detail, owner, due } = entry;
    const fact: Fact = { kind, title, detail, owner, due, status: "resolved" };
    void run(() => change({ op: "save", id, fact }));
  };
  const reference = isReference(entry.kind);
  const limit = reference ? 80 : 160;
  const preview =
    reference || isWork(entry.kind)
      ? Array.from(entry.detail).slice(0, limit).join("").trimEnd()
      : entry.detail;
  const shortened = preview.length < entry.detail.length;
  const difference = pending && describeDifference(entry, pending);
  const currentDetails = pending
    ? {
        ...entry,
        owner: pending.owner !== entry.owner ? "" : entry.owner,
        due: pending.due !== entry.due ? "" : entry.due,
        status: pending.status !== entry.status ? ("open" as const) : entry.status,
      }
    : entry;
  const tentative =
    proposal &&
    (proposal.due && proposal.due !== entry.due
      ? T(`Possible date: ${dateLabel(proposal.due)}`, `日程の候補：${dateLabel(proposal.due)}`)
      : proposal.owner && proposal.owner !== entry.owner
        ? T(`Possible owner: ${proposal.owner}`, `担当者の候補：${proposal.owner}`)
        : T(
            `Discussed: ${proposal.detail || proposal.title}`,
            `検討中：${proposal.detail || proposal.title}`,
          ));
  return (
    <li className="knowledge-entry" data-kind={entry.kind} id={entryElementId(id)} tabIndex={-1}>
      <EntryLine
        entry={entry}
        current={currentDetails}
        today={today}
        ownerName={ownerTitle(currentDetails.owner)}
        changed={lastVisit > 0 && changeTime(entry) > lastVisit}
      >
        {canPause && (
          <IconButton
            icon="pause"
            label={T(`Pause ${title} until mentioned`, `次に話題になるまで「${title}」を一時停止`)}
            disabled={busy}
            onClick={act("pause")}
          />
        )}
        {editable && !dismissed && parked(entry, today) && (
          <IconButton
            icon="restore"
            label={T(`Resume ${title}`, `${title}を再開`)}
            disabled={busy}
            onClick={act("resume")}
          />
        )}
        {canManage && !pending && (
          <IconButton
            icon="check"
            label={T(`Mark ${title} as done`, `${title}を完了にする`)}
            disabled={busy}
            onClick={markDone}
          />
        )}
        <Evidence version={entry} project={project} entry={id} compact />
        {menu.some(Boolean) && (
          <Menu label={T(`Actions for ${title}`, `${title}の操作`)} items={menu}>
            <IconButton icon="more" label={T(`Actions for ${title}`, `${title}の操作`)} disabled={busy} />
          </Menu>
        )}
      </EntryLine>
      {parked(entry, today) && (
        <p className="knowledge-detail">
          {entry.pausedAt !== undefined
            ? T("Paused until mentioned in a new meeting", "新しい会議で話題になるまで一時停止")
            : T(
                `Deferred until ${dateLabel(entry.deferredUntil!)}`,
                `${dateLabel(entry.deferredUntil!)}まで延期`,
              )}
        </p>
      )}
      {entry.detail && (
        <p className="knowledge-detail">
          {shortened && !expanded ? `${preview}…` : entry.detail}
          {shortened && (
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? T("Show less", "閉じる") : T("Show more", "続きを読む")}
            </button>
          )}
        </p>
      )}
      {isReference(entry.kind) && (entry.pronunciation || Boolean(entry.aliases?.length)) && (
        <p className="knowledge-reference-aliases">
          {[entry.pronunciation, entry.aliases?.join(T(", ", "、"))].filter(Boolean).join(" · ")}
        </p>
      )}
      <EntryChanges entry={entry} lastVisit={lastVisit} />
      {!!tentative && proposal && !pending && !dismissed && (
        <div className="knowledge-tentative">
          <span>{tentative}</span>
          <Evidence version={proposal} project={project} entry={id} compact />
        </div>
      )}
      {pending && difference && !dismissed && (
        <details className="knowledge-conflict">
          <summary>
            <Icon n="alert" size={14} />
            <span className="knowledge-conflict-label">
              <span>{difference.label}</span>
              {difference.current && difference.other && (
                <span className="knowledge-conflict-values">
                  {T(
                    `${difference.current} or ${difference.other}`,
                    `${difference.current} または ${difference.other}`,
                  )}
                </span>
              )}
            </span>
            <Icon n="right" size={14} />
          </summary>
          <div className="knowledge-versions">
            {[
              {
                version: entry,
                value: difference.current,
                label: T("Current entry", "現在の内容"),
                action: T("Keep current entry", "現在の内容を維持"),
                op: "reject",
              },
              {
                version: pending,
                value: difference.other,
                label: T("Other record", "別の記録"),
                action: T("Use this version", "この内容を使う"),
                op: "accept",
              },
            ].map(({ version, value, label, action, op }) => (
              <div className="knowledge-version" key={op}>
                <h3>{label}</h3>
                {value && <p className="knowledge-version-value">{value}</p>}
                {entry.title !== pending.title && difference.field !== "title" && <p>{version.title}</p>}
                <FactMeta
                  fact={{
                    ...version,
                    due: entry.due !== pending.due && difference.field !== "due" ? version.due : "",
                    owner: entry.owner !== pending.owner && difference.field !== "owner" ? version.owner : "",
                    status:
                      entry.status !== pending.status && difference.field !== "status"
                        ? version.status
                        : "open",
                  }}
                />
                {entry.detail !== pending.detail && version.detail && (
                  <p className="knowledge-detail">{version.detail}</p>
                )}
                <Evidence version={version} project={project} entry={id} />
                {editable && (
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={act(op as "accept" | "reject")}
                  >
                    {action}
                  </button>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {historyOpen && (
        <Dialog title={T("Change history", "変更履歴")} onClose={() => showHistory(false)} wide>
          <ol className="knowledge-history-list">
            {entry.history
              .slice()
              .reverse()
              .map((version, index) => (
                <li key={`${version.at}-${index}`}>
                  <p className="meta">{when(version.at)}</p>
                  <p>{version.title}</p>
                  <FactMeta fact={version} />
                  {version.detail && <p className="knowledge-detail">{version.detail}</p>}
                  <Evidence version={version} project={project} entry={id} />
                </li>
              ))}
          </ol>
        </Dialog>
      )}
    </li>
  );
}

const tentative = (e: Entry) => e.status === "proposed";
const complete = (e: Entry) =>
  e.status === "resolved" && !e.pending && ["action", "deadline", "question", "risk"].includes(e.kind);

function KnowledgeSortMenu({ sort, change }: { sort: KnowledgeSort; change: (sort: KnowledgeSort) => void }) {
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

function TopicSignal({ entry, today }: { entry: Entry; today: number }) {
  if (isWork(entry.kind) && hasDeadline(entry)) {
    const days = daysUntil(entry.due, today);
    if (days <= 3 && days >= -14)
      return <small data-tone={days < 0 ? "overdue" : "soon"}>{relativeDate(entry.due, today)}</small>;
  }
  if (entry.progress === "blocked" && !olderEntry(entry, today))
    return <small data-tone="blocked">{TT(WORK_STYLE.blocked.label)}</small>;
  return null;
}

function Explorer({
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
          <input
            type="search"
            aria-label={labels.search}
            placeholder={T("Search titles, details and owners", "タイトル、内容、担当者を検索")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <Select<string>
          aria-label={labels.kind}
          value={kind}
          onChange={setKind}
          options={[
            ["", labels.kind],
            ...kinds
              .filter((k) => entries.some((e) => e.kind === k))
              .map((k) => [k, TT(KIND_NAMES[k])] as const),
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
                  <small>{TT(KIND_NAMES[e.kind])}</small>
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

type Group = { label: string; entries: Entry[]; search?: string; anchor?: string; filter?: WorkState };
function organize(entries: Entry[]) {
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

function GroupSection({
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
          <input
            type="search"
            aria-label={group.search}
            placeholder={group.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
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

function WorkFilters({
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

function Processing({
  data,
  editable,
  busy,
  onRun,
  onRebuild,
}: {
  data: Knowledge;
  editable: boolean;
  busy: boolean;
  onRun: (command: Command) => void;
  onRebuild: () => void;
}) {
  const { total, processed, running, auto, error, runs } = data;
  const coverage =
    total > 0
      ? T(`${processed} of ${total} records processed`, `${total} 件中 ${processed} 件を処理済み`)
      : "";
  const run = runs.find((log) => !log.failed);
  return (
    <div className="knowledge-processing">
      <div className="knowledge-processing-top">
        <div role="status">
          {running && <p>{T("Updating knowledge…", "ナレッジを更新中…")}</p>}
          {coverage && <p className="meta">{coverage}</p>}
          {!running && run && (
            <p className="meta">{T(`Last updated ${when(run.at)}`, `最終更新：${when(run.at)}`)}</p>
          )}
        </div>
        {editable && (
          <div className="knowledge-controls">
            {running ? (
              <button type="button" className="button" disabled={busy} onClick={() => onRun({ op: "stop" })}>
                {auto
                  ? T("Stop and turn off auto-update", "停止して自動更新をオフにする")
                  : T("Stop update", "更新を停止")}
              </button>
            ) : (
              <button
                type="button"
                className="button"
                disabled={busy || total === 0}
                onClick={() => onRun({ op: "update" })}
              >
                {error ? T("Retry update", "更新を再試行") : T("Update from records", "記録から更新")}
              </button>
            )}
          </div>
        )}
      </div>
      {running && total > 0 && (
        <progress value={processed} max={total} aria-label={T("Records processed", "処理済みの記録数")} />
      )}
      {error && (
        <p role="alert" className="problem">
          {error === "provider_access" && editable
            ? T(
                "The AI provider denied access. Check the model and account before you retry.",
                "AI プロバイダーがアクセスを拒否しました。モデルとアカウントを確認してから再試行してください。",
              )
            : T(
                "The update did not finish. Entries from earlier updates are still available.",
                "更新が完了しませんでした。以前に更新した項目は引き続き表示されます。",
              )}
        </p>
      )}
      {editable && (
        <div className="knowledge-settings-body">
          <label className="knowledge-toggle">
            <input
              type="checkbox"
              checked={auto}
              disabled={busy}
              onChange={(e) => onRun({ op: "auto", enabled: e.target.checked })}
            />
            <span>{T("Update automatically when records change", "記録が変わったときに自動で更新")}</span>
          </label>
          <p className="hint">
            {T(
              "Only records shared with the whole project contribute. OpenMimi sends their transcripts to the configured AI provider.",
              "プロジェクト全体に共有された記録だけを処理します。対象の文字起こしを設定済みの AI プロバイダーに送信します。",
            )}
          </p>
          <button
            type="button"
            className="button"
            disabled={busy || running || total === 0}
            onClick={onRebuild}
          >
            {T("Rebuild from records", "記録から再作成")}
          </button>
          {runs.length > 0 && (
            <details className="knowledge-history">
              <summary>{T("Recent updates", "更新履歴")}</summary>
              <ul>
                {runs.slice(0, 5).map((log, index) => (
                  <li key={`${log.at}-${index}`}>
                    <p>
                      {when(log.at)} ·{" "}
                      {log.failed
                        ? T("Failed", "失敗")
                        : T(`${log.changes} changes`, `${log.changes} 件の変更`)}
                    </p>
                    <p className="meta">
                      {log.model} · {T(`Prompt ${log.prompt}`, `プロンプト ${log.prompt}`)} ·{" "}
                      {T(`${(log.ms / 1000).toFixed(1)} s`, `${(log.ms / 1000).toFixed(1)} 秒`)}
                    </p>
                    <p className="meta">
                      {T(
                        `Tokens: ${log.input.toLocaleString()} in, ${log.output.toLocaleString()} out`,
                        `トークン：入力 ${log.input.toLocaleString()}、出力 ${log.output.toLocaleString()}`,
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

export function ProjectKnowledge({ project }: { project: Folder }) {
  const { id, level } = project,
    { say, session } = useApp(),
    visitKey = `openmimi.knowledge.visit.${session.me?.id ?? "workspace"}.${id}`,
    [data, setData] = useState<Knowledge>(),
    [problem, setProblem] = useState(""),
    [updateProblem, setUpdateProblem] = useState(""),
    [reload, setReload] = useState(0),
    [busy, setBusy] = useState(false),
    [editing, setEditing] = useState<{ entry?: Entry }>(),
    [settingsOpen, setSettingsOpen] = useState(false),
    [recentOpen, setRecentOpen] = useState(false),
    [selectedStatus, setSelectedStatus] = useState<WorkFilter>(),
    [sort, setSort] = useState<KnowledgeSort>("urgency"),
    [exploring, setExploring] = useState(false),
    [subject, setSubject] = useState(""),
    [section, setSection] = useState(""),
    [detailId, setDetailId] = useState<string>(),
    [lastVisit] = useState(() => {
      try {
        const saved = history.state?.knowledgeLastVisit;
        return typeof saved === "number" ? saved : Number(localStorage.getItem(visitKey)) || 0;
      } catch {
        return 0;
      }
    }),
    [rebuild, setRebuild] = useState(false),
    panel = useRef<HTMLDivElement>(null),
    mutating = useRef(false);
  const [today, setToday] = useState(() => dayStart(new Date()));
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(() => setToday(dayStart(new Date())), midnight.getTime() - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [today]);
  const running = data?.running ?? false;
  const auto = data?.auto ?? false;
  const loaded = Boolean(data);
  useEffect(() => {
    if (!loaded) return;
    const returnTo = new URLSearchParams(location.hash.slice(1)).get("entry");
    const reveal = () => {
      const target = new URLSearchParams(location.hash.slice(1)).get("entry");
      setDetailId(target && !focusEntry(target) ? target : undefined);
    };
    reveal();
    addEventListener("moved", reveal);
    addEventListener("popstate", reveal);
    try {
      if (!returnTo) localStorage.setItem(visitKey, String(Date.now()));
      if (history.state?.knowledgeLastVisit === undefined)
        history.replaceState({ ...history.state, knowledgeLastVisit: lastVisit }, "");
    } catch {
      /* Knowledge remains usable when browser storage is unavailable. */
    }
    return () => {
      removeEventListener("moved", reveal);
      removeEventListener("popstate", reveal);
    };
  }, [loaded, lastVisit, visitKey]);
  useEffect(() => {
    let stale = false;
    knowledgeApi.get(id).then(
      (result) => {
        if (!stale) setData(result);
      },
      (e) => {
        if (!stale) setProblem(message(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [id, reload]);
  useEffect(() => {
    if ((!running && !auto) || busy) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState === "hidden") {
        timer = setTimeout(poll, 15_000);
        return;
      }
      try {
        const result = await knowledgeApi.get(id);
        if (stale || mutating.current) return;
        setUpdateProblem("");
        setData(result);
        if (!result.running && !result.auto) return;
      } catch {
        if (stale || mutating.current) return;
        setUpdateProblem(
          T(
            "Could not refresh the update status. OpenMimi will try again.",
            "更新状況を取得できませんでした。自動で再試行します。",
          ),
        );
      }
      timer = setTimeout(poll, running ? 2500 : 15_000);
    };
    timer = setTimeout(poll, running ? 1500 : 15_000);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [running, auto, id, busy]);

  const compare = useMemo(() => knowledgeOrder(sort, today), [sort, today]);
  const active = useMemo(
    () => data?.entries.filter((e) => !e.dismissed && !parked(e, today)).sort(compare) ?? [],
    [data, today, compare],
  );
  const current = useMemo(() => active.filter((e) => !complete(e)), [active]);
  const topics = useMemo(
    () => knowledgeTopics(current).sort((a, b) => compare(a.entries[0]!, b.entries[0]!)),
    [current, compare],
  );
  if (!data)
    return problem ? (
      <div className="knowledge-panel">
        <p className="problem" role="alert">
          {problem}
        </p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setProblem("");
            setReload((r) => r + 1);
          }}
        >
          {T("Try again", "再試行")}
        </button>
      </div>
    ) : (
      <div
        className="skeleton lines"
        role="status"
        aria-label={T("Loading project knowledge", "ナレッジを読み込み中")}
      >
        <i />
        <i />
        <i />
      </div>
    );

  const editable = level === 2,
    inactive = data.entries
      .filter((entry) => !entry.dismissed && parked(entry, today))
      .sort((a, b) => (b.pausedAt ?? 0) - (a.pausedAt ?? 0)),
    dismissed = data.entries.filter((entry) => entry.dismissed);
  const topic = topics.find((t) => t.label === subject);
  const detail = data.entries.find((e) => e.id === detailId && !e.dismissed);

  const ownerTitle = ownerLookup(active);
  const actions = active.filter((entry) => isWork(entry.kind));
  const counts: { state: WorkFilter; count: number }[] = workStates
    .map((state) => ({ state, count: actions.filter((entry) => workMatches(entry, state, today)).length }))
    .filter(({ count }) => count > 0);
  const riskCount = active.filter((entry) => entry.kind === "risk" && !complete(entry)).length;
  if (riskCount) counts.push({ state: "risk", count: riskCount });
  const selected = counts.some(({ state }) => state === selectedStatus) ? selectedStatus : undefined;
  const filter = selected === "risk" ? undefined : selected;
  const finished = active.filter((entry) => complete(entry) && (filter !== "done" || !isWork(entry.kind)));
  const { overview, work: groups, context: references } = organize(current);
  const chosen = [...groups, ...references].find((g) => g.label === section);
  const directory = !topic && !chosen && !exploring && current.length > 20;
  const context = chosen || directory || topic || exploring ? [] : references;
  let work = directory || exploring ? [] : groups;
  if (chosen) work = [chosen];
  if (topic) work = organize(topic.entries).work;
  if (selected === "risk") work = groups.filter((g) => g.anchor === "knowledge-risks");
  if (filter) {
    work = [
      {
        label: T("Actions and deadlines", "対応事項と期限"),
        anchor: "knowledge-actions",
        filter,
        entries: actions.filter((e) => workMatches(e, filter, today)),
      },
    ];
  }
  const showDirectory = !chosen && !topic && !selected && !exploring && topics.length > 0;
  const showExplorer = (value: boolean) => {
    setSelectedStatus(undefined);
    setSubject("");
    setSection("");
    setExploring(value);
    setDetailId(undefined);
  };
  const recent = lastVisit
    ? active.filter((entry) => changeTime(entry) > lastVisit).sort((a, b) => changeTime(b) - changeTime(a))
    : [];
  const recentLabel = T("Changes since last visit", "前回の表示以降の変更");

  const change = async (command: Command, rev = data.rev) => {
    if (mutating.current)
      throw new Error(T("Please wait for the current change.", "変更が完了するまでお待ちください。"));
    mutating.current = true;
    setBusy(true);
    setUpdateProblem("");
    try {
      setData(await knowledgeApi.change(id, command, rev));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const latest = await knowledgeApi.get(id).catch(() => null);
        if (latest) setData(latest);
        throw new Error(
          T(
            "Knowledge changed while you were working. Check the current entry and try again.",
            "操作中にナレッジが更新されました。現在の内容を確認して再試行してください。",
          ),
        );
      }
      throw e;
    } finally {
      mutating.current = false;
      setBusy(false);
    }
    if (
      command.op === "dismiss" ||
      command.op === "defer" ||
      command.op === "pause" ||
      (command.op === "save" && command.fact.status === "resolved")
    )
      setDetailId(undefined);
    if (command.op === "pause" || command.op === "pauseMany") {
      const ids = "ids" in command ? command.ids : [command.id];
      say(
        T(
          ids.length === 1
            ? "Paused for everyone until mentioned."
            : `${ids.length} entries paused for everyone until mentioned.`,
          `${ids.length} 件を次に話題になるまで全員の画面で一時停止しました。`,
        ),
        false,
        {
          label: T("Undo", "元に戻す"),
          run: () => void change({ op: "resumeMany", ids }, rev + 1).catch((e) => say(message(e), true)),
        },
      );
    }
    if (command.op === "dismiss" || command.op === "restore") {
      say(
        command.op === "dismiss"
          ? T("Entry hidden.", "項目を非表示にしました。")
          : T("Entry restored.", "項目を元に戻しました。"),
      );
      panel.current?.focus({ preventScroll: true });
    }
    if (command.op === "accept" || command.op === "reject") {
      requestAnimationFrame(() => {
        const row = document.getElementById(entryElementId(command.id));
        const archive = row?.closest<HTMLDetailsElement>(".knowledge-archive");
        if (archive) archive.open = true;
        row?.focus({ preventScroll: true });
      });
    }
  };
  const process = (command: Command) => {
    void change(command).catch((e) => setUpdateProblem(message(e)));
  };
  const renderEntry = (entry: Entry) => (
    <EntryRow
      key={entry.id}
      project={id}
      entry={entry}
      editable={editable}
      busy={busy}
      change={change}
      today={today}
      lastVisit={lastVisit}
      ownerTitle={ownerTitle}
      onEdit={() => setEditing({ entry })}
    />
  );
  const cleanup = (entries: Entry[]) =>
    editable && (
      <KnowledgeCleanup
        entries={entries}
        rev={data.rev}
        today={today}
        busy={busy}
        kindLabel={(kind) => TT(KIND_NAMES[kind])}
        pause={(ids) => change({ op: "pauseMany", ids })}
      />
    );
  const controls = (editable || lastVisit > 0) && (
    <div className="knowledge-tools">
      {!exploring && cleanup(selected || topic || chosen ? work.flatMap((group) => group.entries) : current)}
      {lastVisit > 0 && (
        <IconButton
          icon="clock"
          label={recentLabel}
          aria-haspopup="dialog"
          onClick={() => setRecentOpen(true)}
        />
      )}
      {editable && (
        <>
          <IconButton
            icon="plus"
            label={T("Add entry", "項目を追加")}
            disabled={busy}
            onClick={() => setEditing({})}
          />
          <IconButton
            icon="gear"
            label={T("Knowledge settings", "ナレッジの設定")}
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen(true)}
          />
        </>
      )}
    </div>
  );
  const hasCurrent = current.length > 0 || !!selected || exploring;
  return (
    <div
      className="knowledge-panel"
      ref={panel}
      tabIndex={-1}
      aria-label={T("Knowledge entries", "ナレッジの項目")}
    >
      {overview && !exploring && !topic && (
        <GroupSection
          controls={controls}
          group={{ label: T("Where things stand", "現在の状況"), entries: [overview] }}
          render={renderEntry}
        />
      )}
      {hasCurrent && (!overview || exploring || topic) && (
        <header className="knowledge-section-head">
          <h2>{exploring ? T("Explorer", "ナレッジ一覧") : T("Knowledge", "ナレッジ")}</h2>
          {controls}
        </header>
      )}
      {(hasCurrent || finished.length > 0) && (
        <>
          {!exploring && (
            <WorkFilters
              counts={counts}
              selected={selected}
              change={(value) => {
                setSelectedStatus(value);
                setSubject("");
                setSection("");
              }}
            />
          )}
          <div className="knowledge-switch">
            <button
              type="button"
              aria-pressed={!exploring && !topic && !selected && !chosen}
              onClick={() => showExplorer(false)}
            >
              <Icon n="book" size={16} />
              {T("Topics", "トピック")}
            </button>
            {topic && (
              <>
                <Icon n="right" size={14} />
                <h2>{topic.label}</h2>
              </>
            )}
            <KnowledgeSortMenu sort={sort} change={setSort} />
            <button type="button" aria-pressed={exploring} onClick={() => showExplorer(true)}>
              <Icon n="search" size={16} />
              {T("Explore all", "すべて検索")}
            </button>
          </div>
        </>
      )}
      {exploring && (
        <Explorer
          cleanup={cleanup}
          render={renderEntry}
          entries={active}
          open={(e) => setDetailId(e.id)}
          today={today}
          lastVisit={lastVisit}
        />
      )}
      {showDirectory && (
        <ul className="knowledge-directory">
          {topics.slice(0, 12).map((t) => (
            <li key={t.label}>
              <button type="button" onClick={() => setSubject(t.label)}>
                <span>{t.label}</span>
                {sort === "urgency" && <TopicSignal entry={t.entries[0]!} today={today} />}
                <small>{T(`${t.entries.length} entries`, `${t.entries.length} 件`)}</small>
                <Icon n="right" size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {directory && !selected && (
        <div className="knowledge-index" id="knowledge-results">
          <h2>{T("Browse by type", "種類別に表示")}</h2>
          {[...groups, ...references]
            .filter((g) => g.anchor !== "knowledge-risks")
            .map((g) => (
              <button
                className="knowledge-filter"
                type="button"
                key={g.label}
                onClick={() => setSection(g.label)}
              >
                {g.label} <b>{g.entries.length}</b>
              </button>
            ))}
        </div>
      )}
      {detail && (
        <Dialog
          key={detail.id}
          side
          title={TT(KIND_NAMES[detail.kind])}
          onClose={() => setDetailId(undefined)}
        >
          <div className="knowledge-panel knowledge-drawer">
            <ul>{renderEntry(detail)}</ul>
            {detail.source && <Evidence version={detail} project={id} entry={detail.id} />}
          </div>
        </Dialog>
      )}
      {(work.length > 0 || context.length > 0) && (
        <div
          id="knowledge-results"
          className={work.length && context.length ? "knowledge-content" : "knowledge-content single"}
        >
          {work.length > 0 && (
            <div className="knowledge-column">
              {work.map((group) => (
                <GroupSection
                  key={subject + group.label + selected}
                  group={group}
                  render={renderEntry}
                  foldOlder={sort === "urgency" ? today : undefined}
                />
              ))}
            </div>
          )}
          {context.length > 0 && (
            <div className="knowledge-column knowledge-context">
              {context.map((group) => (
                <GroupSection key={subject + group.label + selected} group={group} render={renderEntry} />
              ))}
            </div>
          )}
        </div>
      )}
      {!hasCurrent && (
        <div className="knowledge-empty">
          <header className="knowledge-section-head">
            <h2>
              {finished.length + inactive.length > 0
                ? T("No open entries", "未完了の項目はありません")
                : T("No knowledge yet", "ナレッジはまだありません")}
            </h2>
            {controls}
          </header>
          {finished.length + inactive.length === 0 && (
            <div className="knowledge-empty-body">
              <p className="hint">
                {running
                  ? T("Entries appear as records are processed.", "記録の処理が進むと、項目が表示されます。")
                  : data.total === 0
                    ? T(
                        "Knowledge uses records with transcripts that are shared with this project.",
                        "このプロジェクト全体に共有された文字起こしつきの記録を使います。",
                      )
                    : data.processed < data.total
                      ? T(
                          "Find actions, deadlines, and decisions in your project records.",
                          "プロジェクトの記録から、対応事項、期限、決定事項を抽出できます。",
                        )
                      : T(
                          "The processed records did not contain any entries to show.",
                          "処理した記録から表示できる項目が見つかりませんでした。",
                        )}
              </p>
              {editable && data.total > data.processed && !running && (
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => setSettingsOpen(true)}
                >
                  {T("Update from records", "記録から更新")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {!exploring && inactive.length > 0 && (
        <details className="knowledge-archive">
          <summary>
            {T("Paused and deferred", "一時停止中・延期中")} ({inactive.length})
          </summary>
          <ul>{inactive.map(renderEntry)}</ul>
        </details>
      )}
      {!exploring && finished.length > 0 && (
        <details className="knowledge-archive">
          <summary>
            {T("Resolved entries", "解決済みの項目")} ({finished.length})
          </summary>
          <ul>{finished.map(renderEntry)}</ul>
        </details>
      )}
      {recentOpen && (
        <Dialog title={recentLabel} onClose={() => setRecentOpen(false)}>
          {recent.length > 0 ? (
            <ul className="knowledge-recent">
              {recent.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setRecentOpen(false);
                      requestAnimationFrame(() => {
                        if (!focusEntry(entry.id)) setDetailId(entry.id);
                      });
                    }}
                  >
                    {entry.title}
                  </button>
                  <span className="meta">{when(changeTime(entry))}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>{T("No changes since your last visit.", "前回の表示以降に変更はありません。")}</p>
          )}
        </Dialog>
      )}
      {settingsOpen && (
        <Dialog title={T("Knowledge settings", "ナレッジの設定")} onClose={() => setSettingsOpen(false)}>
          <Processing
            data={data}
            editable={editable}
            busy={busy}
            onRun={process}
            onRebuild={() => setRebuild(true)}
          />
          {updateProblem && (
            <p className="problem" role="alert">
              {updateProblem}
            </p>
          )}
          {dismissed.length > 0 && (
            <details className="knowledge-archive">
              <summary>{T("Hidden entries", "非表示の項目")}</summary>
              <ul>{dismissed.map(renderEntry)}</ul>
            </details>
          )}
        </Dialog>
      )}
      {editing && (
        <EditFact
          entry={editing.entry}
          onClose={() => setEditing(undefined)}
          onSave={(fact) => {
            const original = editing.entry;
            if (original) {
              const latest = data.entries.find((entry) => entry.id === original.id);
              if (!latest || latest.dismissed || latest.at !== original.at)
                throw new Error(
                  T(
                    "This entry changed. Close the editor and open the entry again.",
                    "この項目が更新されました。編集画面を閉じて、もう一度開いてください。",
                  ),
                );
            }
            return change({ op: "save", id: original?.id, fact });
          }}
        />
      )}
      {rebuild && (
        <Dialog
          title={T("Rebuild project knowledge?", "ナレッジを再作成しますか？")}
          onClose={() => setRebuild(false)}
          onSubmit={() => {
            setRebuild(false);
            process({ op: "rebuild" });
          }}
          actions={
            <>
              <button type="button" className="button" onClick={() => setRebuild(false)}>
                {T("Cancel", "キャンセル")}
              </button>
              <button className="button primary">{T("Rebuild", "再作成")}</button>
            </>
          }
        >
          <p>
            {T(
              "OpenMimi will process the project's transcripts again. Your manual entries and edits are kept.",
              "プロジェクトの文字起こしをもう一度処理します。手動で追加・編集した内容は保持されます。",
            )}
          </p>
        </Dialog>
      )}
    </div>
  );
}
