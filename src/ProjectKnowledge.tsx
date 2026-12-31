import { kindLabel } from "./knowledge/kinds";
import { InlineError, AsyncState } from "./AsyncState";
import { useMemo, useRef, useState } from "react";
import type { Command, Entry } from "../shared/knowledge";
import type { Folder } from "../shared/library";
import { KnowledgeCleanup } from "./KnowledgeCleanup";
import { isWork, knowledgeOrder, type KnowledgeSort } from "./knowledgeOrder";
import { knowledgeTopics } from "./knowledgeTopics";
import { message, T, when } from "./prefs";
import { useApp } from "./store";
import { Dialog, Icon, IconButton } from "./ui";
import { useKnowledgeUpdates } from "./knowledge/useKnowledgeUpdates";
import { useKnowledgeVisit, useToday, entryElementId, focusEntry } from "./knowledge/useKnowledgeVisit";
import {
  type WorkFilter,
  parked,
  complete,
  ownerLookup,
  workStates,
  workMatches,
  changeTime,
} from "./knowledge/entries";
import { organize, GroupSection } from "./knowledge/Groups";
import { EntryRow } from "./knowledge/EntryRow";
import { WorkFilters, KnowledgeSortMenu } from "./knowledge/WorkFilters";
import { Explorer, TopicSignal } from "./knowledge/Explorer";
import { Evidence } from "./knowledge/EntryDetails";
import { Processing } from "./knowledge/Processing";
import { EditFact } from "./knowledge/EditFact";

export function ProjectKnowledge({ project }: { project: Folder }) {
  const { id, level } = project,
    { say } = useApp(),
    { data, loading, error, reload, busy, updateProblem, setUpdateProblem, save } = useKnowledgeUpdates(id),
    { lastVisit, detailId, setDetailId } = useKnowledgeVisit(id, Boolean(data)),
    today = useToday(),
    running = data?.running ?? false,
    [editing, setEditing] = useState<{ entry?: Entry }>(),
    [settingsOpen, setSettingsOpen] = useState(false),
    [recentOpen, setRecentOpen] = useState(false),
    [selectedStatus, setSelectedStatus] = useState<WorkFilter>(),
    [sort, setSort] = useState<KnowledgeSort>("urgency"),
    [exploring, setExploring] = useState(false),
    [subject, setSubject] = useState(""),
    [section, setSection] = useState(""),
    [rebuild, setRebuild] = useState(false),
    panel = useRef<HTMLDivElement>(null);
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
    return (
      <AsyncState
        loading={loading}
        label={T("Loading project knowledge", "ナレッジを読み込み中")}
        error={error}
        errorClassName="knowledge-panel"
        onRetry={reload}
      />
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
    await save(command, rev);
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
        kindLabel={kindLabel}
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
        <Dialog key={detail.id} side title={kindLabel(detail.kind)} onClose={() => setDetailId(undefined)}>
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
          <InlineError text={updateProblem} />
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
          submit={{ label: T("Rebuild", "再作成") }}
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
