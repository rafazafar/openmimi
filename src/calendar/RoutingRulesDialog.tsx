import { useState } from "react";
import type { CalendarMode, CalendarRule } from "../../shared/calendar";
import { folderPath } from "../../shared/library";
import { calendarApi } from "../api/calendar";
import { ProjectPicker } from "../ProjectPicker";
import { useDestinations } from "../projectChoices";
import { noProject, T } from "../prefs";
import { useApp } from "../store";
import { Dialog, Icon, IconButton, Select } from "../ui";
import { useCalendarChange } from "./useCalendar";

const modeLabel = (mode: CalendarMode) =>
  ({
    bot: T("Auto-send Meet runner", "Meet ランナーを自動送信"),
    remind: T("1-min recording reminder", "開始1分前に録音リマインダー"),
    none: T("Route to project only", "プロジェクト振り分けのみ"),
  })[mode];

export function RoutingRulesDialog({ initial }: { initial: CalendarRule[] }) {
  const { show, folders } = useApp(),
    [rules, setRules] = useState<CalendarRule[]>(initial),
    [pattern, setPattern] = useState(""),
    [folderId, setFolderId] = useState(""),
    [mode, setMode] = useState<CalendarMode>("remind"),
    [busy, setBusy] = useState(false);
  const changeCalendar = useCalendarChange(() => calendarApi.rules().then(setRules, () => undefined));
  const projects = useDestinations();
  const folderName = (id: string | null) =>
    id && folders
      ? folderPath(folders, id)
          .map((x) => x.name)
          .join(" / ") || T("Deleted folder", "削除されたフォルダ")
      : noProject();
  const canAdd = !!pattern.trim() && (folderId ? projects.has(folderId) : mode !== "none") && !busy;
  const add = async () => {
    if (!canAdd) return;
    setBusy(true);
    const ok = await changeCalendar(
      () => calendarApi.addRule({ pattern: pattern.trim(), folderId: folderId || null, mode }),
      T("Calendar rule added.", "カレンダーの振り分けルールを追加しました。"),
    );
    if (ok) {
      setPattern("");
      setFolderId("");
    }
    setBusy(false);
  };
  return (
    <Dialog
      title={T("Calendar routing rules", "カレンダーの自動振り分けルール")}
      wide
      onClose={() => show(null)}
      onSubmit={() => void add()}
      actions={
        <button type="button" className="button" onClick={() => show(null)}>
          {T("Done", "閉じる")}
        </button>
      }
    >
      <div className="calendar-rules">
        <p className="hint">
          {T(
            "Match recurring calendar titles to a project so recordings inherit that project's vocabulary and knowledge automatically.",
            "予定のタイトルに含まれる語句でプロジェクトを自動選択し、用語集やナレッジを録音時から適用します。",
          )}
        </p>
        <div className="rule-form">
          <label className="field">
            <span>{T("Event title contains", "予定のタイトルに含まれる文字")}</span>
            <input
              value={pattern}
              maxLength={120}
              placeholder={T("e.g. Weekly sync, Client A", "例：定例MTG、クライアントA")}
              onChange={(e) => setPattern(e.target.value)}
            />
          </label>
          <div className="pair capture-place">
            <ProjectPicker
              projects={projects}
              label={T("Project or folder", "プロジェクト・フォルダ")}
              value={folderId}
              onChange={setFolderId}
              disabled={busy}
            />
            <label className="field">
              <span>{T("When it starts", "開始時の動作")}</span>
              <Select<CalendarMode>
                value={mode}
                options={[
                  ["remind", modeLabel("remind")],
                  ["bot", modeLabel("bot")],
                  ["none", modeLabel("none")],
                ]}
                onChange={setMode}
              />
            </label>
          </div>
          <button className="button primary" disabled={!canAdd}>
            <Icon n="plus" size={14} />
            {T("Add rule", "ルールを追加")}
          </button>
        </div>
        {rules.length > 0 && (
          <ul className="rule-list">
            {rules.map((r) => (
              <li key={r.id}>
                <div>
                  <b>{r.pattern}</b>
                  <small>
                    {folderName(r.folderId)} · {modeLabel(r.mode)}
                  </small>
                </div>
                <IconButton
                  icon="trash"
                  size={16}
                  label={T(`Delete rule ${r.pattern}`, `「${r.pattern}」のルールを削除`)}
                  onClick={() =>
                    void changeCalendar(
                      () => calendarApi.removeRule(r.id),
                      T("Rule deleted.", "ルールを削除しました。"),
                    )
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
