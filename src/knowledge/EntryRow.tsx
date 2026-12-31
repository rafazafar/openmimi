import { useState } from "react";
import { canPauseEntry, type Command, type Entry, type Fact } from "../../shared/knowledge";
import { DAY_MS, isWork } from "../knowledgeOrder";
import { message, T, when } from "../prefs";
import { Dialog, Icon, IconButton, Menu, type MenuItem } from "../ui";
import { type Change, parked, isReference, describeDifference, dateLabel, changeTime } from "./entries";
import { entryElementId } from "./useKnowledgeVisit";
import { EntryLine, Evidence, EntryChanges, FactMeta } from "./EntryDetails";
import { InlineError } from "../AsyncState";

export function EntryRow({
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
      <InlineError text={problem} />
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
