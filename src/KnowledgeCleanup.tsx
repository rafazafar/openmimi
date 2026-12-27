import { useState } from "react";
import { canPauseEntry, type Entry, type Kind } from "../shared/knowledge";
import { activityDate, hasDeadline, isWork, olderEntry } from "./knowledgeOrder";
import { fold, searchable } from "./knowledgeTopics";
import { message, T } from "./prefs";
import { Checkbox, Dialog, Icon, Select } from "./ui";

type Props = {
  entries: Entry[];
  today: number;
  busy: boolean;
  rev: number;
  kindLabel: (kind: Kind) => string;
  pause: (ids: string[]) => Promise<void>;
};

export function KnowledgeCleanup(props: Props) {
  const [open, setOpen] = useState(false);
  const eligible = props.entries.filter(canPauseEntry);
  if (!eligible.length && !open) return null;
  return (
    <>
      <button
        type="button"
        className="knowledge-clean"
        aria-haspopup="dialog"
        disabled={props.busy}
        onClick={() => setOpen(true)}
      >
        <Icon n="pause" size={14} />
        {T("Clean up", "項目を整理")}
      </button>
      {open && <CleanupDialog {...props} entries={eligible} close={() => setOpen(false)} />}
    </>
  );
}

function CleanupDialog({
  entries,
  today,
  rev,
  busy,
  kindLabel,
  pause,
  close,
}: Props & { close: () => void }) {
  const older = entries.filter((e) => olderEntry(e, today));
  const undated = entries.filter((e) => isWork(e.kind) && !hasDeadline(e));
  const [filter, setFilter] = useState(older.length ? "suggested" : undated.length ? "undated" : "all");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState({ ids: new Set<string>(), rev });
  const [problem, setProblem] = useState("");
  const keyword = fold(query);
  const matches = (filter === "suggested" ? older : filter === "undated" ? undated : entries)
    .filter((e) => !keyword || searchable(e).includes(keyword))
    .sort((a, b) => activityDate(a) - activityDate(b));
  const changed = selection.rev !== rev && selection.ids.size > 0;
  const selected = changed ? new Set<string>() : selection.ids;
  const all = matches.length > 0 && matches.every((e) => selected.has(e.id));
  function select(ids: Set<string>) {
    setProblem("");
    setSelection({ ids, rev });
  }
  async function apply() {
    try {
      await pause(matches.filter((e) => selected.has(e.id)).map((e) => e.id));
      close();
    } catch (e) {
      setProblem(message(e));
    }
  }
  return (
    <Dialog
      wide
      title={T("Clean up knowledge", "ナレッジの整理")}
      dismissible={!busy}
      onClose={close}
      actions={
        <>
          <button type="button" className="button" onClick={close} disabled={busy}>
            {T("Cancel", "キャンセル")}
          </button>
          <button
            type="button"
            className="button primary"
            disabled={busy || !selected.size}
            onClick={() => void apply()}
          >
            {T(`Pause ${selected.size} until mentioned`, `${selected.size} 件を一時停止`)}
          </button>
        </>
      }
    >
      <div className="knowledge-cleanup">
        <p>
          {T(
            "Pause entries for everyone in this project. They return when a newer meeting mentions the same item. You can also resume them manually.",
            "選択した項目をプロジェクト全体で一時停止します。次の会議で同じ項目が話題になると再表示します。手動でも再開できます。",
          )}
        </p>
        <div className="cleanup-inputs">
          <Select<string>
            value={filter}
            aria-label={T("Show entries", "表示する項目")}
            disabled={busy}
            options={[
              ["suggested", T(`Suggested (${older.length})`, `おすすめ（${older.length} 件）`)],
              ["undated", T("Tasks without a firm date", "期限未定の対応事項")],
              ["all", T("All eligible entries", "一時停止できる全項目")],
            ]}
            onChange={(v) => {
              setFilter(v);
              select(new Set());
            }}
          />
          <input
            type="search"
            aria-label={T("Find entries", "項目を検索")}
            placeholder={T("Find entries", "項目を検索")}
            value={query}
            disabled={busy}
            onChange={(e) => {
              setQuery(e.target.value);
              select(new Set());
            }}
          />
        </div>
        {filter === "suggested" && (
          <p className="hint">
            {T(
              "No firm deadline and no recorded update for 14 days, or 30 days for risks, waiting or blocked work.",
              "期限が未確定で、14 日以上更新がない項目です。リスク、待機中、対応不可の項目は 30 日以上が対象です。",
            )}
          </p>
        )}
        {matches.length ? (
          <>
            <label className="cleanup-all">
              <Checkbox
                label={T("Select all matches", "該当する項目をすべて選択")}
                disabled={busy}
                on={all}
                some={selected.size > 0 && !all}
                onChange={(on) => select(new Set(on ? matches.map((e) => e.id) : []))}
              />
              {T(`Select all (${matches.length})`, `すべて選択（${matches.length} 件）`)}
              <small>{T("Last update", "最終更新日")}</small>
            </label>
            <ul className="cleanup-items" key={filter + keyword}>
              {matches.map((e) => {
                const date = activityDate(e);
                return (
                  <li key={e.id}>
                    <label>
                      <input
                        type="checkbox"
                        aria-label={e.title}
                        checked={selected.has(e.id)}
                        disabled={busy}
                        onChange={(event) => {
                          const ids = new Set(selected);
                          if (event.target.checked) ids.add(e.id);
                          else ids.delete(e.id);
                          select(ids);
                        }}
                      />
                      <span>
                        {e.title}
                        <small>
                          {[
                            kindLabel(e.kind),
                            e.owner,
                            e.status === "proposed" && T("Tentative", "未確定"),
                            e.due && T(`Due ${e.due}`, `期限 ${e.due}`),
                            e.locked && T("Edited", "編集済み"),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </span>
                      <small>
                        {date
                          ? new Date(date).toLocaleDateString(T("en-US", "ja-JP"), { dateStyle: "medium" })
                          : T("Date unknown", "日付不明")}
                      </small>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="hint" role="status">
            {T("No matches. Try a different filter.", "該当する項目がありません。条件を変更してください。")}
          </p>
        )}
        {(changed || problem) && (
          <p className="problem" role="alert">
            {problem ||
              T(
                "Knowledge changed. Check the list and select the entries again.",
                "ナレッジが更新されました。内容を確認し、項目を選び直してください。",
              )}
          </p>
        )}
      </div>
    </Dialog>
  );
}
