import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { type Folder, isWorking, type Language, type MeetingListItem, type Session } from "../shared/types";
import { api, upload } from "./api";
import { message, T } from "./prefs";
import { discard, handOver, record, type Recorder, type Saved, type Source, unsaved } from "./recorder";
import { go } from "./ui";

export type Place = { language: Language; folder: string | null };
type Transfer = { name: string; fraction: number };
type Toast = { text: string; problem: boolean };
type Store = {
  session: Session; signOut: () => void;
  folders: Folder[] | null; version: number; gone: ReadonlySet<string>;
  loadFolders: () => Promise<void>;
  /** Something on the server changed, so every list on screen asks again. */
  changed: () => void;
  removeMeetings: (list: { id: string; name: string }[]) => Promise<void>;
  /** Runs a change and reports how it went. */
  attempt: (job: () => Promise<unknown>, done?: string) => Promise<boolean>;
  dialog: ReactNode; show: (dialog: ReactNode) => void;
  toast: Toast | null; say: (text: string, problem?: boolean) => void; hush: () => void;
  /** True while a recording or upload would be lost by closing the tab. */
  busy: boolean; recorder: Recorder | null; /** What went wrong with the recording in progress. Stays until it ends. */ warnings: string[]; transfer: Transfer | null; rescued: Saved[];
  start: (source: Source) => Promise<string | null>; finish: (keep: boolean) => Promise<void>;
  send: (file: File, place: Place) => Promise<boolean>; sendSaved: (saved: Saved) => Promise<void>; dropSaved: (saved: Saved) => void;
};
const Context = createContext<Store | null>(null);
export const useApp = () => useContext(Context)!;

export function Provider({ session, signOut, children }: { session: Session; signOut: () => void; children: ReactNode }) {
  const [folders, setFolders] = useState<Folder[] | null>(null), [version, setVersion] = useState(0), [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [dialog, show] = useState<ReactNode>(null), [toast, setToast] = useState<Toast | null>(null);
  const [recorder, setRecorder] = useState<Recorder | null>(null), [transfer, setTransfer] = useState<Transfer | null>(null), [rescued, setRescued] = useState<Saved[]>([]), [warnings, setWarnings] = useState<string[]>([]), opening = useRef(false);
  const loadFolders = useCallback(() => api.folders().then(setFolders), []);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  const say = useCallback((text: string, problem = false) => setToast({ text, problem }), []), hush = useCallback(() => setToast(null), []);
  useEffect(() => { if (!toast || toast.problem) return; const t = setTimeout(hush, 4000); return () => clearTimeout(t); }, [toast, hush]);

  useEffect(() => {
    if (!session.signedIn) return;
    let stale = false;
    api.folders().then((f) => { if (!stale) setFolders(f); }, (e) => { if (!stale) setToast((t) => t ?? { text: message(e), problem: true }); });
    return () => { stale = true; };
  }, [version, session.signedIn]);

  const attempt = useCallback(async (job: () => Promise<unknown>, done?: string) => {
    try { await job(); if (done) say(done); return true; } catch (e) { say(message(e), true); return false; } finally { changed(); }
  }, [say, changed]);

  /** Takes meetings off the screen at once, and brings back any the server could not delete. */
  const removeMeetings = async (list: { id: string; name: string }[]) => {
    setGone((g) => new Set([...g, ...list.map((m) => m.id)]));
    if (list.some((m) => location.pathname === `/m/${m.id}`)) go("/records");
    const failed = (await Promise.all(list.map((m) => api.remove(m.id).then(() => null, (e) => ({ m, e: message(e) }))))).filter((x) => x !== null);
    if (failed.length) {
      setGone((g) => new Set([...g].filter((id) => !failed.some((f) => f.m.id === id))));
      say(T(`“${failed[0]!.m.name}” was not deleted. ${failed[0]!.e}`, `「${failed[0]!.m.name}」を削除できませんでした。${failed[0]!.e}`), true);
    }
    changed();
  };

  const findRescued = useCallback(() => { unsaved().then(setRescued, () => undefined); }, []);
  useEffect(findRescued, [findRescued]);
  const busy = Boolean(recorder || transfer);
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [busy]);

  const send = async (file: File, { language, folder }: Place) => {
    const from = location.pathname;
    setTransfer({ name: file.name, fraction: 0 });
    try {
      const id = await upload(file, file.name, language, folder, (fraction) => setTransfer({ name: file.name, fraction }));
      // Opens the new meeting, unless the person has moved on to something else meanwhile.
      if (location.pathname === from && !from.startsWith("/m/")) go(`/m/${id}`); else say(T(`${file.name} is uploaded and being transcribed.`, `${file.name} をアップロードしました。文字起こし中です。`));
      return true;
    } catch (e) { say(T(`${file.name} was not uploaded. ${message(e)}`, `${file.name} をアップロードできませんでした。${message(e)}`), true); return false; }
    finally { setTransfer(null); changed(); }
  };
  const sendSaved = async (saved: Saved) => {
    await handOver(saved, (file) => send(file, { language: saved.language ?? "ja+en", folder: saved.folder ?? null })).catch((e) => say(message(e), true));
    findRescued();
  };
  const start = async (source: Source) => {
    if (opening.current || recorder) return null;
    opening.current = true; setWarnings([]);
    try { setRecorder(await record(source, (text) => setWarnings((w) => [...w, text]))); go("/recording"); return null; } catch (e) { return message(e); } finally { opening.current = false; }
  };
  const finish = async (keep: boolean) => {
    const r = recorder!;
    await r.stop(); setRecorder(null);
    if (location.pathname === "/recording") go("/", true);
    if (keep) await sendSaved(r.saved); else { await discard(r.saved.id); findRescued(); }
  };
  return <Context value={{ session, signOut, folders, loadFolders, version, gone, changed, removeMeetings, attempt, dialog, show, toast, say, hush, busy, recorder, warnings, transfer, rescued, start, finish, send, sendSaved, dropSaved: (s) => void discard(s.id).then(findRescued) }}>{children}</Context>;
}

const seen = new Map<string, MeetingListItem[]>();
export const seenName = (id: string) => { for (const list of seen.values()) { const m = list.find((x) => x.id === id); if (m) return m.name; } };
/** The meetings in one place: undefined for all of them, null for those outside any folder. */
export function useMeetings(folder?: string | null) {
  const { version, gone, session } = useApp(), key = folder === undefined ? "*" : folder ?? "";
  const [got, setGot] = useState<{ key: string; list: MeetingListItem[] } | null>(null), [problem, setProblem] = useState(""), asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    try { const list = await api.list(folder); seen.set(key, list); if (mine === asked.current) { setGot({ key, list }); setProblem(""); } }
    catch (e) { if (mine === asked.current) setProblem(message(e)); }
  }, [folder, key]);
  useEffect(() => { if (session.signedIn) void load(); }, [load, version, session.signedIn]);
  const list = (got?.key === key ? got.list : seen.get(key))?.filter((m) => !gone.has(m.id)) ?? null;
  const working = list?.some((m) => isWorking(m.status)) ?? false;
  useEffect(() => { if (!working) return; const t = setInterval(() => void load(), 3000); return () => clearInterval(t); }, [working, load]);
  return { list, problem, retry: () => { setProblem(""); void load(); } };
}
