import { botPhase } from "../Runners";
import { Confirm } from "../Confirm";
import { useMemo, useState } from "react";
import { type Folder, folderPath } from "../../shared/library";
import type { MeetingListItem } from "../../shared/meetings";
import { libraryApi } from "../api/library";
import { Creator, needsAccounts } from "../people";
import { length, N, stateName, T, when } from "../prefs";
import { useApp } from "../store";
import {
  Checkbox,
  FileIcon,
  Icon,
  IconButton,
  Link,
  Menu,
  PlaceIcon,
  PrivateTag,
  SharedTag,
  Star,
  useMedia,
} from "../ui";
import { useSelection } from "../useSelection";
import { type Kind, visibleMeetings } from "./views";
import { SelectionActions } from "./SelectionActions";
import { useLibraryActions } from "./useLibraryActions";
import { useDrop, drag } from "./drag";
import { folderItems, MeetingMenu } from "./Menus";

export function Table({
  folders,
  meetings,
  showPlace,
}: {
  folders: Folder[];
  meetings: MeetingListItem[];
  showPlace?: boolean;
}) {
  const accounts = useApp().session.accounts,
    compact = useMedia("(max-width: 560px)"),
    [only, setOnly] = useState<Kind>("all"),
    [oldest, setOldest] = useState(false);
  const kinds: Record<Kind, string> = {
    all: T("All Types", "すべての種類"),
    folder: folders.every((f) => f.root)
      ? T("Projects", "プロジェクト")
      : folders.some((f) => f.root)
        ? T("Projects and folders", "プロジェクトとフォルダ")
        : T("Folders", "フォルダ"),
    text: T("Text", "テキスト"),
    audio: T("Audio", "音声"),
    video: T("Video", "動画"),
  };
  const shown = useMemo(() => visibleMeetings(meetings, only, oldest), [meetings, only, oldest]);
  const places = only === "all" || only === "folder" ? folders : [];
  const { picked, chosen, clear, pick, selectAll } = useSelection(shown);
  const selection = chosen.length > 0 && <SelectionActions chosen={chosen} clear={clear} />;
  return (
    <>
      <table className={selection ? "records-selected" : ""}>
        <thead>
          <tr>
            <th className="tick">{shown.length > 0 && <Checkbox {...selectAll} />}</th>
            <th className="name">
              {selection}
              <Menu
                label={T("Type", "種類")}
                align="start"
                items={(Object.keys(kinds) as Kind[])
                  .filter((k) => k !== "folder" || folders.length)
                  .map((k) => ({ label: kinds[k], on: k === only, run: () => setOnly(k) }))}
              >
                <button type="button" className="sort">
                  {kinds[only]}
                  <Icon n="down" size={12} />
                </button>
              </Menu>
            </th>
            <th className="long">{T("Duration", "長さ")}</th>
            <th className="date" aria-sort={oldest ? "ascending" : "descending"}>
              <button
                type="button"
                className={`sort on ${oldest ? "flip" : ""}`}
                onClick={() => setOldest(!oldest)}
              >
                {T("Date created", "作成日")}
                <Icon n="arrow" size={12} />
              </button>
            </th>
            <th className={`who ${accounts ? "" : "off"}`} title={accounts ? undefined : needsAccounts()}>
              {T("Creator", "作成者")}
            </th>
          </tr>
        </thead>
        <tbody>
          {places.map((f) => (
            <FolderRow key={f.id} f={f} />
          ))}
          {shown.map((m) => (
            <MeetingRow
              key={m.id}
              compact={compact}
              m={m}
              on={picked.has(m.id)}
              onPick={(on) => pick(m.id, on)}
              dragging={picked.has(m.id) ? chosen : [m]}
              showPlace={showPlace}
            />
          ))}
        </tbody>
      </table>
      {!places.length && !shown.length && (
        <p className="none">{T("No records of this type.", "この種類の記録はありません。")}</p>
      )}
    </>
  );
}
export function FolderRow({
  f,
  listed,
}: {
  f: Folder;
  /** In the list of projects, which goes by their latest update. */ listed?: boolean;
}) {
  const a = useLibraryActions(),
    drop = useDrop(f.level === 2 ? f.id : undefined);
  return (
    <tr
      draggable={f.level === 2}
      onDragStart={drag({ folder: f.id, from: [f.parentId], hidden: f.everyone === 0 })}
      {...drop.props}
      className={drop.over ? "over" : ""}
    >
      <td className="tick" />
      <td className="name">
        <div>
          <PlaceIcon project={f.root} />
          <Link to={`/folders/${f.id}`}>{f.name}</Link>
          {f.everyone === 0 && <PrivateTag />}
          <span className="tools">
            <Star on={f.starred} onChange={(on) => a.star("folders", f.id, on)} />
            <Menu label={f.name} items={folderItems(f, a)}>
              <IconButton icon="more" label={T(`More for ${f.name}`, `${f.name} のメニュー`)} />
            </Menu>
          </span>
        </div>
      </td>
      {!listed && <td className="long">--</td>}
      <td className="date">{when(listed ? f.updatedAt : f.createdAt)}</td>
      <td className="who">
        <Creator id={f.ownerId} />
      </td>
    </tr>
  );
}

function MeetingRow({
  compact,
  m,
  on,
  onPick,
  dragging,
  showPlace,
}: {
  compact: boolean;
  m: MeetingListItem;
  on: boolean;
  onPick: (on: boolean) => void;
  dragging: MeetingListItem[];
  showPlace?: boolean;
}) {
  const a = useLibraryActions(),
    { folders } = useApp(),
    state = m.bot ? botPhase(m.bot) : stateName(m.status),
    place =
      showPlace && folders
        ? folderPath(folders, m.folderId)
            .map((f) => f.name)
            .join(" / ")
        : "",
    edit = m.level === 2;
  return (
    <tr
      draggable={edit}
      onDragStart={drag({
        meetings: dragging.map((x) => x.id),
        from: dragging.map((x) => x.folderId),
        hidden: dragging.some((x) => x.everyone === 0),
      })}
      aria-selected={on}
      className={on ? "on" : ""}
    >
      <td className="tick">
        <Checkbox label={T(`Select ${m.name}`, `${m.name} を選択`)} on={on} onChange={onPick} />
      </td>
      <td className={compact ? "name compact-record" : "name"} colSpan={compact ? 2 : 1}>
        <div>
          <FileIcon type={m.contentType} />
          <Link to={`/m/${m.id}`} aria-label={m.name} title={m.name}>
            {compact ? (
              <>
                <span>{m.name}</span>
                <small>
                  {when(m.createdAt)}
                  {m.duration !== null && " · " + length(m.duration)}
                </small>
              </>
            ) : (
              m.name
            )}
          </Link>
          {m.everyone === 0 && <PrivateTag />}
          {m.isPublic && !state && <SharedTag />}
          {state && <span className={`pill ${m.status}`}>{state}</span>}
          {place && (
            <span className="pill place" title={place}>
              {place}
            </span>
          )}
          <span className="tools">
            <Star on={m.starred} onChange={(x) => a.star("meetings", m.id, x)} />
            <MeetingMenu m={m} />
          </span>
        </div>
      </td>
      {!compact && (
        <>
          <td className="long">{length(m.duration)}</td>
          <td className="date">{when(m.createdAt)}</td>
          <td className="who">
            <Creator id={m.ownerId} />
          </td>
        </>
      )}
    </tr>
  );
}

/** What was deleted, with the way back and the way out. */
export function TrashTable({ meetings }: { meetings: MeetingListItem[] }) {
  const { restoreMeetings, attempt, show } = useApp();
  const { picked, chosen, clear, pick, selectAll } = useSelection(meetings);
  const ask = (list: MeetingListItem[]) =>
    show(
      <Confirm
        title={
          list.length === 1
            ? T(`Delete “${list[0]!.name}” permanently?`, `「${list[0]!.name}」を完全に削除しますか？`)
            : T(`Delete ${list.length} records permanently?`, `${list.length}件の記録を完全に削除しますか？`)
        }
        action={T("Delete permanently", "完全に削除")}
        onYes={() => {
          clear();
          void attempt(
            async () => {
              for (const m of list) await libraryApi.removeForever(m.id);
            },
            T("Deleted permanently.", "完全に削除しました。"),
          );
        }}
      >
        {T(
          "The recording, transcript and minutes are deleted for everyone. This cannot be undone.",
          "録音、文字起こし、議事録がすべて削除され、全員が閲覧できなくなります。元に戻すことはできません。",
        )}
      </Confirm>,
    );
  const back = (list: MeetingListItem[]) => {
    clear();
    void restoreMeetings(list.map((m) => m.id));
  };
  return (
    <>
      <div className="picked trash-bar" role="toolbar" aria-label={T("Trash", "ゴミ箱")}>
        {chosen.length ? (
          <>
            <b>{N(chosen.length, "selected", "selected", "件を選択中")}</b>
            <button className="button" onClick={() => back(chosen)}>
              <Icon n="restore" />
              {T("Restore", "元に戻す")}
            </button>
            <button className="button danger" onClick={() => ask(chosen)}>
              <Icon n="trash" />
              {T("Delete permanently", "完全に削除")}
            </button>
            <IconButton icon="x" label={T("Clear selection", "選択を解除")} onClick={clear} />
          </>
        ) : (
          <>
            <p>
              {T(
                "Records stay here until you delete them permanently.",
                "完全に削除するまで、記録はここに残ります。",
              )}
            </p>
            <button className="button danger" onClick={() => ask(meetings)}>
              {T("Empty trash", "ゴミ箱を空にする")}
            </button>
          </>
        )}
      </div>
      <table className={chosen.length ? "picking" : ""}>
        <thead>
          <tr>
            <th className="tick">
              <Checkbox {...selectAll} />
            </th>
            <th className="name">{T("Name", "名前")}</th>
            <th className="long">{T("Duration", "長さ")}</th>
            <th className="date">{T("Date deleted", "削除日")}</th>
            <th className="who">{T("Creator", "作成者")}</th>
          </tr>
        </thead>
        <tbody>
          {meetings.map((m) => (
            <tr key={m.id} className={picked.has(m.id) ? "on" : ""}>
              <td className="tick">
                <Checkbox
                  label={T(`Select ${m.name}`, `${m.name} を選択`)}
                  on={picked.has(m.id)}
                  onChange={(on) => pick(m.id, on)}
                />
              </td>
              <td className="name">
                <div>
                  <FileIcon type={m.contentType} />
                  <span className="title-text">{m.name}</span>
                  <span className="tools">
                    <IconButton icon="restore" label={T("Restore", "元に戻す")} onClick={() => back([m])} />
                    <IconButton
                      icon="trash"
                      label={T("Delete permanently", "完全に削除")}
                      onClick={() => ask([m])}
                    />
                  </span>
                </div>
              </td>
              <td className="long">{length(m.duration)}</td>
              <td className="date">{when(m.deletedAt!)}</td>
              <td className="who">
                <Creator id={m.ownerId} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
