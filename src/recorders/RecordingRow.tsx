import type { RecordedMeeting } from "../../shared/recorders/connections";
import { T } from "../prefs";
import { ProjectPicker } from "../ProjectPicker";
import type { Destinations } from "../projectChoices";
import { Checkbox, Icon, Link } from "../ui";

export type RecordingDetails = { title: string; primary: string; secondary: string; value: string };
type Props = {
  details: RecordingDetails;
  done?: RecordedMeeting;
  projects: Destinations;
  project: string;
  canRemove: boolean;
  on: boolean;
  busy: boolean;
  disabled: boolean;
  blocked?: string;
  active?: string;
  failed: boolean;
  pending: boolean;
  queued: boolean;
  restoring: boolean;
  toggle(on: boolean): void;
  setProject(id: string): void;
  restore(meeting: RecordedMeeting): void;
};

export function RecordingRow({
  details: { title, primary, secondary, value },
  done,
  projects,
  project,
  canRemove,
  on,
  busy,
  disabled,
  blocked,
  active,
  failed,
  pending,
  queued,
  restoring,
  toggle,
  setProject,
  restore,
}: Props) {
  const state =
    blocked ??
    active ??
    (failed ? T("Failed", "失敗") : queued ? T("Queued", "待機中") : T("New", "未取り込み"));
  const name = (
    <span className="library-date" title={title}>
      <b>{primary}</b>
      {secondary && <span>{secondary}</span>}
    </span>
  );
  const saved = done?.folderId
    ? (projects.get(done.folderId)?.path ?? T("Project", "プロジェクト"))
    : T("Unassigned", "未分類");
  const open = T("Open meeting", "記録を開く") + " · " + title;
  return (
    <li className="library-grid library-row" data-checked={on} data-imported={!!done} data-active={!!active}>
      {done?.inTrash ? (
        <span className="library-name library-trash">
          <Icon n="trash" size={18} />
          {name}
        </span>
      ) : canRemove && done ? (
        <span className="library-name library-clean-item">
          <label>
            <Checkbox
              label={T("Select recording", "録音を選択") + " · " + title}
              on={on}
              disabled={disabled}
              onChange={toggle}
            />
          </label>
          <Link to={"/m/" + done.id} aria-label={open} title={open}>
            {name}
          </Link>
        </span>
      ) : done ? (
        <Link to={"/m/" + done.id} className="library-name" aria-label={open} title={open}>
          <Icon n="cloudCheck" size={18} />
          {name}
        </Link>
      ) : (
        <label className="library-name">
          <Checkbox label={title} on={on} disabled={busy || !!blocked || pending} onChange={toggle} />
          {name}
        </label>
      )}
      <span className="library-size">{value}</span>
      {done?.inTrash ? (
        <span className="library-state blocked">
          {T("In Trash", "ゴミ箱")}
          <button
            type="button"
            className="link"
            aria-label={T("Restore", "復元") + " · " + title}
            disabled={disabled}
            onClick={() => restore(done)}
          >
            {restoring ? <i className="spin" /> : T("Restore", "復元")}
          </button>
        </span>
      ) : active && done ? (
        <span className="library-state">
          <i className="spin" />
          {active}
        </span>
      ) : done ? (
        <span className="library-state library-imported">
          <Icon n="check" size={15} />
          {T("Imported", "取り込み済み")}
        </span>
      ) : (
        <span className={"library-state" + (blocked ? " blocked" : failed ? " problem" : "")}>
          {active ? <i className="spin" /> : <i />}
          {state}
        </span>
      )}
      <div className="library-destination">
        {done ? (
          <span className="library-saved" title={saved}>
            <Icon n="folder" size={17} />
            <span>{saved}</span>
          </span>
        ) : blocked ? (
          "—"
        ) : (
          <ProjectPicker
            compact
            projects={projects}
            label={T("Project for ", "保存先 ") + title}
            value={project}
            disabled={busy}
            onChange={setProject}
          />
        )}
      </div>
      {done && !done.inTrash && <Icon n="right" size={16} />}
    </li>
  );
}
