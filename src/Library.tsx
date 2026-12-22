import { type DragEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { type ExportFormat, exportMeeting, EXPORTS } from "../shared/transcript";
import { type Folder, folderHeight, folderPath, MAX_FOLDER_DEPTH, type MeetingListItem, type Usage } from "../shared/types";
import { api } from "./api";
import { inOrder, useWays } from "./New";
import { formatName, length, N, size, stateName, T, when, words } from "./prefs";
import { useApp, useMeetings } from "./store";
import { Checkbox, Dialog, Empty, FileIcon, FolderIcon, go, Icon, IconButton, type IconName, later, Link, Menu, type MenuItem, Off, OffIcon } from "./ui";

/* ---------- dialogs ---------- */
export function Confirm({ title, action, onYes, children }: { title: string; action: string; onYes: () => void; children: ReactNode }) {
  const { show } = useApp();
  return <Dialog title={title} onClose={() => show(null)} onSubmit={() => { show(null); onYes(); }}
    actions={<><button type="button" className="button" onClick={() => show(null)}>{T("Cancel", "キャンセル")}</button><button className="button destructive">{action}</button></>}><p>{children}</p></Dialog>;
}
function NameDialog({ title, label, action, value = "", max, onSave }: { title: string; label: string; action: string; value?: string; max: number; onSave: (name: string) => void }) {
  const { show } = useApp(), [name, setName] = useState(value), ok = name.trim() && name.trim() !== value;
  return (
    <Dialog title={title} onClose={() => show(null)} onSubmit={() => { if (ok) { show(null); onSave(name.trim()); } }}
      actions={<><button type="button" className="button" onClick={() => show(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary" disabled={!ok}>{action}</button></>}>
      <label className="field"><span>{label}</span><input value={name} maxLength={max} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} placeholder={value ? undefined : T("Name the new folder", "新しいフォルダの名前")} /></label>
    </Dialog>
  );
}
function MoveDialog({ title, from, moving, onMove }: { title: string; from: string | null | undefined; moving?: string; onMove: (to: string | null) => void }) {
  const { show, folders } = useApp(), all = folders ?? [], [to, setTo] = useState<string | null | undefined>(from), height = moving ? folderHeight(all, moving) : 0;
  const blocked = (id: string) => moving !== undefined && (folderPath(all, id).some((f) => f.id === moving) || folderPath(all, id).length + height > MAX_FOLDER_DEPTH);
  const row = (id: string | null, name: string, depth: number) => (
    <label key={id ?? ""} style={{ paddingLeft: 12 + depth * 20 }}><input type="radio" name="to" checked={to === id} disabled={id !== null && blocked(id)} onChange={() => setTo(id)} /><Icon n="folder" /><span>{name}</span>{id === from && <small>{T("Current location", "現在の場所")}</small>}</label>
  );
  return (
    <Dialog title={title} onClose={() => show(null)} onSubmit={() => { if (to === undefined) return; show(null); onMove(to); }}
      actions={<><button type="button" className="button" onClick={() => show(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary" disabled={to === undefined || to === from}>{T("Move", "移動")}</button></>}>
      <fieldset className="pick"><legend className="sr">{T("Move to", "移動先")}</legend>{row(null, T("All Records", "すべての記録"), 0)}{inOrder(all).map(({ f, depth }) => row(f.id, f.name, depth + 1))}</fieldset>
      {!all.length && <p className="hint">{T("There are no folders yet.", "フォルダはまだありません。")}</p>}
    </Dialog>
  );
}

/* ---------- actions ---------- */
export const save = (name: string, format: ExportFormat, text: string) => {
  const a = document.createElement("a"), url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  a.href = url; a.download = `${name.replace(/[/\\:*?"<>|]/g, "-")}.${format}`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
type Named = { id: string; name: string; folderId: string | null };
export function useActions() {
  const { show, attempt, folders, loadFolders, removeMeetings } = useApp(), nameOf = (id: string | null) => folders?.find((f) => f.id === id)?.name ?? T("All Records", "すべての記録");
  const move = (list: string[], to: string | null) => attempt(() => Promise.all(list.map((id) => api.move(id, to))), T(`Moved to ${nameOf(to)}.`, `「${nameOf(to)}」に移動しました。`));
  const moveFolder = (id: string, to: string | null) => attempt(() => api.changeFolder(id, { parentId: to }), T(`Moved to ${nameOf(to)}.`, `「${nameOf(to)}」に移動しました。`));
  return {
    move, moveFolder,
    newFolder: (parent: string | null) => show(<NameDialog title={T("Create new folder", "新しいフォルダを作成")} label={T("Folder Name", "フォルダ名")} action={T("Create", "作成")} max={100} onSave={(name) => void attempt(async () => { const { id } = await api.makeFolder(name, parent); await loadFolders(); if (/^\/(records|folders)/.test(location.pathname)) go(`/folders/${id}`); }, T("Folder created.", "フォルダを作成しました。"))} />),
    renameFolder: (f: Folder) => show(<NameDialog title={T("Rename folder", "フォルダ名を変更")} label={T("Folder Name", "フォルダ名")} action={T("Save", "保存")} value={f.name} max={100} onSave={(name) => void attempt(() => api.changeFolder(f.id, { name }))} />),
    askMoveFolder: (f: Folder) => show(<MoveDialog title={T("Move to Folder", "フォルダに移動")} from={f.parentId} moving={f.id} onMove={(to) => void moveFolder(f.id, to)} />),
    deleteFolder: (f: Folder) => show(<Confirm title={T(`Delete the folder “${f.name}”?`, `フォルダ「${f.name}」を削除しますか？`)} action={T("Delete folder", "フォルダを削除")} onYes={() => { if (location.pathname === `/folders/${f.id}`) go(f.parentId ? `/folders/${f.parentId}` : "/records"); void attempt(() => api.removeFolder(f.id), T("Folder deleted.", "フォルダを削除しました。")); }}>{T(`Only the folder is deleted. The meetings and folders in it move to ${nameOf(f.parentId)}.`, `削除されるのはフォルダだけです。中の記録とフォルダは「${nameOf(f.parentId)}」に移動します。`)}</Confirm>),
    rename: (m: Named) => show(<NameDialog title={T("Rename", "名前を変更")} label={T("Title", "タイトル")} action={T("Save", "保存")} value={m.name} max={200} onSave={(name) => void attempt(() => api.rename(m.id, name))} />),
    askMove: (list: Named[]) => show(<MoveDialog title={T("Move to Folder", "フォルダに移動")} from={list.every((m) => m.folderId === list[0]!.folderId) ? list[0]!.folderId : undefined} onMove={(to) => void move(list.map((m) => m.id), to)} />),
    download: (m: Named, format: ExportFormat) => attempt(async () => save(m.name, format, exportMeeting(await api.get(m.id), format, words()))),
    remove: (list: Named[], then?: () => void) => show(<Confirm title={list.length === 1 ? T(`Delete “${list[0]!.name}”?`, `「${list[0]!.name}」を削除しますか？`) : T(`Delete ${list.length} records?`, `${list.length}件の記録を削除しますか？`)} action={T("Delete permanently", "完全に削除")} onYes={() => { void removeMeetings(list); then?.(); }}>{T("The recording, transcript and minutes are deleted for everyone. This cannot be undone.", "録音、文字起こし、議事録がすべて削除され、全員が閲覧できなくなります。元に戻すことはできません。")}</Confirm>),
  };
}
export const exportItems = (run: (f: ExportFormat) => void): MenuItem[] => (Object.keys(EXPORTS) as ExportFormat[]).map((f) => ({ label: formatName(f), icon: "download", run: () => run(f) }));

/* ---------- dragging into folders ---------- */
const DRAG = "application/x-openmimi";
type Dragged = { folder: string } | { meetings: string[] };
const drag = (what: Dragged) => (e: DragEvent) => { e.dataTransfer.setData(DRAG, JSON.stringify(what)); e.dataTransfer.effectAllowed = "move"; };
function useDrop(to: string | null) {
  const { move, moveFolder } = useActions(), [over, setOver] = useState(false), ours = (e: DragEvent) => e.dataTransfer.types.includes(DRAG);
  return { over, props: {
    onDragOver: (e: DragEvent) => { if (ours(e)) { e.preventDefault(); setOver(true); } }, onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => { if (!ours(e)) return; e.preventDefault(); setOver(false); const d = JSON.parse(e.dataTransfer.getData(DRAG)) as Dragged; if ("meetings" in d) void move(d.meetings, to); else if (d.folder !== to) void moveFolder(d.folder, to); },
  } };
}

/* ---------- table ---------- */
const kind = (type: string) => (type.startsWith("video/") ? "video" : "audio");
type Kind = "all" | "folder" | "audio" | "video";
function Table({ folders, meetings, showPlace }: { folders: Folder[]; meetings: MeetingListItem[]; showPlace?: boolean }) {
  const actions = useActions(), [only, setOnly] = useState<Kind>("all"), [oldest, setOldest] = useState(false), [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const kinds: Record<Kind, string> = { all: T("All Types", "すべての種類"), folder: T("Folders", "フォルダ"), audio: T("Audio", "音声"), video: T("Video", "動画") };
  const shown = useMemo(() => { const l = meetings.filter((m) => only === "all" || kind(m.contentType) === only); return oldest ? l.reverse() : l; }, [meetings, only, oldest]);
  const places = only === "all" || only === "folder" ? folders : [], chosen = shown.filter((m) => picked.has(m.id));
  const pick = (id: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  return (
    <>
      {chosen.length > 0 && (
        <div className="picked" role="toolbar" aria-label={T("Selected records", "選択した記録")}>
          <b>{N(chosen.length, "selected", "selected", "件を選択中")}</b>
          <button className="button" onClick={() => actions.askMove(chosen)}><Icon n="folderMove" />{T("Move to Folder", "フォルダに移動")}</button>
          <button className="button danger" onClick={() => actions.remove(chosen, () => setPicked(new Set()))}><Icon n="trash" />{T("Delete", "削除")}</button>
          <IconButton icon="x" label={T("Clear selection", "選択を解除")} onClick={() => setPicked(new Set())} />
        </div>
      )}
      <table className={chosen.length ? "picking" : ""}>
        <thead><tr>
          <th className="tick">{shown.length > 0 && <Checkbox label={T("Select all", "すべて選択")} on={chosen.length === shown.length} some={chosen.length > 0 && chosen.length < shown.length} onChange={(on) => setPicked(new Set(on ? shown.map((m) => m.id) : []))} />}</th>
          <th className="name"><Menu label={T("Type", "種類")} align="start" items={(Object.keys(kinds) as Kind[]).filter((k) => k !== "folder" || folders.length).map((k) => ({ label: kinds[k], on: k === only, run: () => setOnly(k) }))}><button type="button" className="sort">{kinds[only]}<Icon n="down" size={12} /></button></Menu></th>
          <th className="long">{T("Duration", "長さ")}</th>
          <th className="date" aria-sort={oldest ? "ascending" : "descending"}><button type="button" className={`sort on ${oldest ? "flip" : ""}`} onClick={() => setOldest(!oldest)}>{T("Date created", "作成日")}<Icon n="arrow" size={12} /></button></th>
          <th className="who off" title={later()}>{T("Creator", "作成者")}</th>
        </tr></thead>
        <tbody>
          {places.map((f) => <FolderRow key={f.id} f={f} />)}
          {shown.map((m) => <MeetingRow key={m.id} m={m} on={picked.has(m.id)} onPick={(on) => pick(m.id, on)} dragging={picked.has(m.id) ? chosen.map((x) => x.id) : [m.id]} showPlace={showPlace} />)}
        </tbody>
      </table>
      {!places.length && !shown.length && <p className="none">{T("No records of this type.", "この種類の記録はありません。")}</p>}
    </>
  );
}
export const folderItems = (f: Folder, a: ReturnType<typeof useActions>): MenuItem[] => [
  { label: T("Rename", "名前を変更"), icon: "edit", run: () => a.renameFolder(f) }, { label: T("New subfolder", "サブフォルダを作成"), icon: "folderPlus", run: () => a.newFolder(f.id) },
  { label: T("Move to Folder", "フォルダに移動"), icon: "folderMove", run: () => a.askMoveFolder(f) }, { label: T("Share", "共有"), icon: "share" }, null, { label: T("Delete folder", "フォルダを削除"), icon: "trash", danger: true, run: () => a.deleteFolder(f) }];
function FolderRow({ f }: { f: Folder }) {
  const a = useActions(), drop = useDrop(f.id);
  return (
    <tr draggable onDragStart={drag({ folder: f.id })} {...drop.props} className={drop.over ? "over" : ""}>
      <td className="tick" /><td className="name"><div><FolderIcon /><Link to={`/folders/${f.id}`}>{f.name}</Link><span className="tools"><OffIcon icon="star" label={T("Star", "スターを付ける")} /><Menu label={f.name} items={folderItems(f, a)}><IconButton icon="more" label={T(`More for ${f.name}`, `${f.name} のメニュー`)} /></Menu></span></div></td>
      <td className="long">--</td><td className="date">{when(f.createdAt)}</td><td className="who off">--</td>
    </tr>
  );
}
function MeetingRow({ m, on, onPick, dragging, showPlace }: { m: MeetingListItem; on: boolean; onPick: (on: boolean) => void; dragging: string[]; showPlace?: boolean }) {
  const a = useActions(), { folders } = useApp(), state = stateName(m.status), place = showPlace && folders?.find((f) => f.id === m.folderId);
  return (
    <tr draggable onDragStart={drag({ meetings: dragging })} aria-selected={on} className={on ? "on" : ""}>
      <td className="tick"><Checkbox label={T(`Select ${m.name}`, `${m.name} を選択`)} on={on} onChange={onPick} /></td>
      <td className="name"><div><FileIcon type={m.contentType} /><Link to={`/m/${m.id}`}>{m.name}</Link>{state && <span className={`pill ${m.status}`}>{state}</span>}{place && <span className="pill place">{place.name}</span>}
        <span className="tools"><OffIcon icon="star" label={T("Star", "スターを付ける")} /><Menu label={m.name} items={[
          { label: T("Rename", "名前を変更"), icon: "edit", run: () => a.rename(m) }, { label: T("Move to Folder", "フォルダに移動"), icon: "folderMove", run: () => a.askMove([m]) }, { label: T("Share", "共有"), icon: "share" }, null,
          ...(m.status === "ready" || m.status === "summarizing" ? [...exportItems((f) => void a.download(m, f)), null] : []),
          { label: T("Delete permanently", "完全に削除"), icon: "trash", danger: true, run: () => a.remove([m]) }]}><IconButton icon="more" label={T(`More for ${m.name}`, `${m.name} のメニュー`)} /></Menu></span></div></td>
      <td className="long">{length(m.duration)}</td><td className="date">{when(m.createdAt)}</td><td className="who off">--</td>
    </tr>
  );
}
const Loading = () => <div className="skeleton" role="status" aria-label={T("Loading", "読み込み中")}>{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div>;
const Failed = ({ text, retry }: { text: string; retry: () => void }) => <div className="notice bad" role="alert"><Icon n="alert" /><p>{text}</p><button className="button" onClick={retry}>{T("Try again", "再試行")}</button></div>;

function Rescued() {
  const { rescued, busy, sendSaved, dropSaved, show } = useApp();
  if (busy) return null;
  return rescued.map((r) => (
    <div className="notice" key={r.id}><Icon n="mic" />
      <p>{T(`The recording you started ${when(r.startedAt)} was never uploaded.`, `${when(r.startedAt)} に開始した録音がアップロードされていません。`)}</p>
      <button className="button primary" onClick={() => void sendSaved(r)}>{T("Upload", "アップロード")}</button>
      <button className="button plain danger" onClick={() => show(<Confirm title={T("Delete this recording?", "この録音を削除しますか？")} action={T("Delete", "削除")} onYes={() => dropSaved(r)}>{T("This cannot be undone.", "元に戻すことはできません。")}</Confirm>)}>{T("Delete", "削除")}</button>
    </div>
  ));
}

/* ---------- pages ---------- */
const useTitle = (t: string) => useEffect(() => { document.title = t ? `${t} · OpenMimi` : "OpenMimi"; }, [t]);
function greeting() {
  const h = new Date().getHours();
  return h < 5 || h >= 18 ? T("Good evening", "こんばんは") : h < 12 ? T("Good morning", "おはようございます") : T("Good afternoon", "こんにちは");
}
export function Home() {
  const { list, problem, retry } = useMeetings(), { version } = useApp(), ways = useWays(), [usage, setUsage] = useState<Usage | null>(null);
  useTitle("");
  useEffect(() => { let stale = false; api.usage().then((u) => { if (!stale) setUsage(u); }, () => undefined); return () => { stale = true; }; }, [version]);
  return (
    <div className="card home">
      <div className="home-main">
        <Rescued />
        <h1><span aria-hidden="true">👋</span>{greeting()}</h1>
        <p className="sub">{T("Record or upload a meeting to get a transcript and minutes.", "会議を録音またはアップロードすると、文字起こしと議事録を作成します。")}</p>
        <div className="ways-grid">{ways.map(({ icon: w, tone }) => "label" in w && (w.run
          ? <button key={w.label} type="button" className={`way ${tone}`} onClick={w.run}><Icon n={w.icon!} size={20} /><span>{w.label}</span></button>
          : <Off key={w.label} className="way" label={w.label} why={w.why}><Icon n={w.icon!} size={20} /><span>{w.label}</span></Off>))}</div>
        <h2>{T("Records", "記録")}</h2>
        <div className="chips">
          <span className="chip on"><Icon n="clock" size={14} />{T("Recent", "最近")}</span>
          <Off className="chip" label={T("Starred", "スター付き")}><Icon n="star" size={14} />{T("Starred", "スター付き")}</Off>
          <Off className="chip" label={T("Created by me", "自分が作成")}><Icon n="people" size={14} />{T("Created by me", "自分が作成")}</Off>
          <Off className="chip" label={T("Shared with me", "共有された記録")}><Icon n="share" size={14} />{T("Shared with me", "共有された記録")}</Off>
        </div>
        {problem && <Failed text={problem} retry={retry} />}
        {list ? list.length ? <Table folders={[]} meetings={list} showPlace /> : <Empty art="wave" title={T("No records yet", "記録はまだありません")}>{T("Your meetings will be listed here.", "会議がここに表示されます。")}</Empty> : !problem && <Loading />}
      </div>
      <aside>
        <section className="usage"><h2>{T("Workspace usage", "ワークスペースの利用状況")}</h2>
          <dl><div><dt>{T("Transcribed", "文字起こし")}</dt><dd>{usage ? length(usage.seconds) : "--"}</dd></div><div><dt>{T("Records", "記録")}</dt><dd>{usage?.meetings ?? "--"}</dd></div><div><dt>{T("Storage used", "使用容量")}</dt><dd>{usage ? size(usage.bytes) : "--"}</dd></div></dl>
        </section>
        <section className="events off" title={later()}><h2>{T("Today’s Events", "今日の予定")}</h2><Icon n="calendar" size={28} /><b>{T("Record calendar meetings", "カレンダーの会議を録音")}</b><p>{T("Connecting a calendar is not available yet.", "カレンダー連携はまだ使えません。")}</p></section>
      </aside>
    </div>
  );
}

function TreeItem({ to, folder, icon, children, depth = 0, on, tools }: { to: string; folder?: string | null; icon: IconName; children: string; depth?: number; on: boolean; tools?: ReactNode }) {
  const drop = useDrop(folder ?? null), inside = folder !== undefined;
  return <div className={`tree-item ${on ? "on" : ""} ${drop.over ? "over" : ""}`} style={{ paddingLeft: 12 + depth * 20 }} {...(inside ? drop.props : {})} {...(folder ? { draggable: true, onDragStart: drag({ folder }) } : {})}><Link to={to} draggable={false} aria-current={on ? "page" : undefined}><Icon n={icon} /><span>{children}</span></Link>{tools}</div>;
}
function Tree({ folder }: { folder?: string | null }) {
  const { folders } = useApp(), a = useActions();
  return (
    <nav className="tree" aria-label={T("Folders", "フォルダ")}>
      <TreeItem to="/records/recent" icon="clock" on={folder === undefined}>{T("Recent", "最近")}</TreeItem>
      <Off className="tree-item" label={T("Starred", "スター付き")}><Icon n="star" />{T("Starred", "スター付き")}</Off>
      <Off className="tree-item" label={T("Created by me", "自分が作成")}><Icon n="people" />{T("Created by me", "自分が作成")}</Off>
      <Off className="tree-item" label={T("Shared with me", "共有された記録")}><Icon n="share" />{T("Shared with me", "共有された記録")}</Off>
      <hr />
      <TreeItem to="/records" folder={null} icon="folder" on={folder === null} tools={<IconButton className="add" icon="plus" size={12} label={T("Create new folder", "新しいフォルダを作成")} onClick={() => a.newFolder(null)} />}>{T("All Records", "すべての記録")}</TreeItem>
      {inOrder(folders ?? []).map(({ f, depth }) => <TreeItem key={f.id} to={`/folders/${f.id}`} folder={f.id} icon="folder" depth={depth + 1} on={folder === f.id}
        tools={<Menu label={f.name} items={folderItems(f, a)}><IconButton icon="more" size={14} label={T(`More for ${f.name}`, `${f.name} のメニュー`)} /></Menu>}>{f.name}</TreeItem>)}
      <Off className="tree-item" label={T("Trash", "ゴミ箱")}><Icon n="trash" />{T("Trash", "ゴミ箱")}</Off>
    </nav>
  );
}
/** One folder. null is the top level, undefined is every meeting by date. */
export function Records({ folder }: { folder?: string | null }) {
  const { list, problem, retry } = useMeetings(folder), { folders } = useApp(), a = useActions(), ways = useWays(folder ?? null);
  const here = folder ? folders!.find((f) => f.id === folder)! : null, inside = folder === undefined ? [] : (folders ?? []).filter((f) => f.parentId === folder);
  const title = here?.name ?? (folder === null ? T("All Records", "すべての記録") : T("Recent", "最近")), path = here ? folderPath(folders!, here.parentId) : [];
  useTitle(title);
  return (
    <div className="card records">
      <Tree folder={folder} />
      <div className="listing">
        <header>
          <div className="heading">
            {here && <p className="crumbs"><Link to="/records">{T("All Records", "すべての記録")}</Link>{path.map((f) => <span key={f.id}><Icon n="right" size={12} /><Link to={`/folders/${f.id}`}>{f.name}</Link></span>)}</p>}
            <h1>{folder === undefined ? <Icon n="clock" size={20} /> : <FolderIcon />}<span>{title}</span>{here && <><Menu label={here.name} align="start" items={folderItems(here, a)}><IconButton icon="down" size={14} label={T("Folder menu", "フォルダのメニュー")} /></Menu><OffIcon icon="star" label={T("Star", "スターを付ける")} /></>}</h1>
          </div>
          {folder !== undefined && <button type="button" className="button" onClick={() => a.newFolder(folder)}><Icon n="folderPlus" /><span>{T("Create new folder", "新しいフォルダ")}</span></button>}
          <Menu label={T("New Recording", "新しい記録")} items={ways.map((w) => w.icon)}><button type="button" className="button primary"><Icon n="plus" size={14} />{T("New Recording", "新しい記録")}</button></Menu>
        </header>
        <Rescued />
        {problem && <Failed text={problem} retry={retry} />}
        {list && folders ? list.length || inside.length ? <Table folders={inside} meetings={list} showPlace={folder === undefined} />
          : <Empty art="folder" title={here ? T("This folder is empty", "このフォルダは空です") : T("No records yet", "記録はまだありません")}>{here ? T("Record or upload a meeting here, or drag records in from another folder.", "ここに会議を録音・アップロードするか、別のフォルダから記録をドラッグしてください。") : T("Record or upload a meeting to get started.", "会議を録音またはアップロードして始めましょう。")}</Empty> : !problem && <Loading />}
      </div>
    </div>
  );
}
