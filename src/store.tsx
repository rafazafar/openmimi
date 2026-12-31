import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CalendarView } from "../shared/calendar";
import { type Folder } from "../shared/library";
import { isWorking, type Language, type MeetingListItem } from "../shared/meetings";
import { type Person, type Session } from "../shared/accounts";
import { libraryApi, type Where } from "./api/library";
import { accountApi } from "./api/account";
import { meetingsApi } from "./api/meetings";
import { upload } from "./api/upload";
import { message, T } from "./prefs";
import { discard, handOver, record, type Recorder, type Saved, type Source, unsaved } from "./recorder";
import { go } from "./ui";
import { useCachedResource } from "./useResource";

export type Place = { language: Language; folder: string | null; event?: Saved["event"] };
type Transfer = { name: string; fraction: number };
type Toast = {
  text: string;
  problem: boolean;
  /** Something to do about it, such as undoing it. */ act?: { label: string; run: () => void };
};
type Store = {
  session: Session;
  views: ReturnType<typeof createViewCache>;
  signOut: () => void;
  /** Asks the server again who is signed in and how the workspace is set up. */ refresh: () => Promise<void>;
  /** Everyone who has signed in. Empty with a shared password. */
  people: Person[];
  person: (id: string | null) => Person | undefined;
  folders: Folder[] | null;
  version: number;
  gone: ReadonlySet<string>;
  loadFolders: () => Promise<Folder[]>;
  /** Something on the server changed, so every list on screen asks again. */
  changed: () => void;
  removeMeetings: (list: { id: string; name: string; folderId: string | null }[]) => Promise<void>;
  restoreMeetings: (ids: string[]) => Promise<boolean>;
  /** Runs a change and reports how it went. */
  attempt: (job: () => Promise<unknown>, done?: string) => Promise<boolean>;
  dialog: ReactNode;
  show: (dialog: ReactNode) => void;
  toast: Toast | null;
  say: (text: string, problem?: boolean, act?: Toast["act"]) => void;
  hush: () => void;
  /** True while a recording or upload would be lost by closing the tab. */
  busy: boolean;
  recorder: Recorder | null;
  /** What went wrong with the recording in progress. Stays until it ends. */ warnings: string[];
  transfer: Transfer | null;
  rescued: Saved[];
  start: (source: Source) => Promise<string | null>;
  finish: (keep: boolean) => Promise<void>;
  send: (file: File, place: Place) => Promise<boolean>;
  sendSaved: (saved: Saved) => Promise<void>;
  dropSaved: (saved: Saved) => void;
};
const Context = createContext<Store | null>(null);
export const useApp = () => useContext(Context)!;

export function Provider({
  session,
  signOut,
  refresh,
  children,
}: {
  session: Session;
  signOut: () => void;
  refresh: () => Promise<void>;
  children: ReactNode;
}) {
  // The provider stays mounted when a session expires. Keep data for each sign-in separate.
  const views = useMemo(createViewCache, [session.me?.id, session.signedIn]);
  const [folders, setFolders] = useState<Folder[] | null>(null),
    [version, setVersion] = useState(0),
    [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [dialog, show] = useState<ReactNode>(null),
    [toast, setToast] = useState<Toast | null>(null);
  const [recorder, setRecorder] = useState<Recorder | null>(null),
    [transfer, setTransfer] = useState<Transfer | null>(null),
    [rescued, setRescued] = useState<Saved[]>([]),
    [warnings, setWarnings] = useState<string[]>([]),
    opening = useRef(false),
    ended = useRef(() => {});
  const [people, setPeople] = useState<Person[]>([]);
  const loadFolders = useCallback(async () => {
    const next = await libraryApi.folders();
    setFolders(next);
    return next;
  }, []);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  const say = useCallback(
      (text: string, problem = false, act?: Toast["act"]) => setToast({ text, problem, act }),
      [],
    ),
    hush = useCallback(() => setToast(null), []);
  useEffect(() => {
    if (!toast || toast.problem) return;
    const t = setTimeout(hush, toast.act ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [toast, hush]);

  useEffect(() => {
    if (!session.signedIn) return;
    let stale = false;
    libraryApi.folders().then(
      (f) => {
        if (!stale) setFolders(f);
      },
      (e) => {
        if (!stale) setToast((t) => t ?? { text: message(e), problem: true });
      },
    );
    if (session.accounts)
      accountApi.people().then(
        (p) => {
          if (!stale) setPeople(p);
        },
        () => undefined,
      );
    return () => {
      stale = true;
    };
  }, [version, session.signedIn, session.accounts]);
  const person = (id: string | null) =>
    id === null
      ? undefined
      : id === session.me?.id && session.accounts
        ? session.me
        : people.find((p) => p.id === id);

  const attempt = useCallback(
    async (job: () => Promise<unknown>, done?: string) => {
      try {
        await job();
        if (done) say(done);
        return true;
      } catch (e) {
        say(message(e), true);
        return false;
      } finally {
        changed();
      }
    },
    [say, changed],
  );

  const restoreMeetings = (ids: string[]) => {
    setGone((g) => new Set([...g].filter((id) => !ids.includes(id))));
    return attempt(() => Promise.all(ids.map(libraryApi.restore)), T("Restored.", "元に戻しました。"));
  };
  /** Takes records off the screen at once, and brings back any the server could not move to the trash. */
  const removeMeetings = async (list: { id: string; name: string; folderId: string | null }[]) => {
    setGone((g) => new Set([...g, ...list.map((m) => m.id)]));
    const open = list.find((m) => location.pathname === `/m/${m.id}`);
    if (open) go(open.folderId ? `/folders/${open.folderId}` : "/records/unassigned");
    const failed = (
        await Promise.all(
          list.map((m) =>
            meetingsApi.remove(m.id).then(
              () => null,
              (e) => ({ m, e: message(e) }),
            ),
          ),
        )
      ).filter((x) => x !== null),
      moved = list.filter((m) => !failed.some((f) => f.m.id === m.id));
    // The list asks the server again below, so nothing needs to stay hidden here.
    setGone(
      (g) => new Set([...g].filter((id) => !list.some((m) => m.id === id) || moved.some((m) => m.id === id))),
    );
    if (failed.length)
      say(
        T(
          `“${failed[0]!.m.name}” was not deleted. ${failed[0]!.e}`,
          `「${failed[0]!.m.name}」を削除できませんでした。${failed[0]!.e}`,
        ),
        true,
      );
    else
      say(
        list.length === 1
          ? T("Moved to trash.", "ゴミ箱に移動しました。")
          : T(`${list.length} records moved to trash.`, `${list.length}件の記録をゴミ箱に移動しました。`),
        false,
        { label: T("Undo", "元に戻す"), run: () => void restoreMeetings(moved.map((m) => m.id)) },
      );
    changed();
  };

  const findRescued = useCallback(() => {
    unsaved().then(setRescued, () => undefined);
  }, []);
  useEffect(findRescued, [findRescued]);
  const busy = Boolean(recorder || transfer);
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [busy]);

  const send = async (file: File, { language, folder, event }: Place) => {
    const from = location.pathname;
    setTransfer({ name: file.name, fraction: 0 });
    try {
      const id = await upload(
        file,
        file.name,
        language,
        folder,
        (fraction) => setTransfer({ name: file.name, fraction }),
        undefined,
        event,
      );
      // Opens the new meeting, unless the person has moved on to something else meanwhile.
      if (location.pathname === from && !from.startsWith("/m/")) go(`/m/${id}`);
      else
        say(
          T(
            `${file.name} is uploaded and being transcribed.`,
            `${file.name} をアップロードしました。文字起こし中です。`,
          ),
        );
      return true;
    } catch (e) {
      say(
        T(
          `${file.name} was not uploaded. ${message(e)}`,
          `${file.name} をアップロードできませんでした。${message(e)}`,
        ),
        true,
      );
      return false;
    } finally {
      setTransfer(null);
      changed();
    }
  };
  const sendSaved = async (saved: Saved) => {
    await handOver(saved, (file) =>
      send(file, { language: saved.language ?? "ja+en", folder: saved.folder ?? null, event: saved.event }),
    ).catch((e) => say(message(e), true));
    findRescued();
  };
  const start = async (source: Source) => {
    if (opening.current || recorder) return null;
    opening.current = true;
    setWarnings([]);
    try {
      setRecorder(
        await record(
          source,
          (text) => setWarnings((w) => [...w, text]),
          () => ended.current(),
        ),
      );
      go("/recording");
      return null;
    } catch (e) {
      return message(e);
    } finally {
      opening.current = false;
    }
  };
  const finish = async (keep: boolean) => {
    const r = recorder;
    if (!r) return;
    await r.stop();
    setRecorder(null);
    if (location.pathname === "/recording") go("/", true);
    if (keep) await sendSaved(r.saved);
    else {
      await discard(r.saved.id);
      findRescued();
    }
  };
  ended.current = () => void finish(true);
  return (
    <Context
      value={{
        session,
        views,
        signOut,
        refresh,
        people,
        person,
        folders,
        loadFolders,
        version,
        gone,
        changed,
        removeMeetings,
        restoreMeetings,
        attempt,
        dialog,
        show,
        toast,
        say,
        hush,
        busy,
        recorder,
        warnings,
        transfer,
        rescued,
        start,
        finish,
        send,
        sendSaved,
        dropSaved: (s) => void discard(s.id).then(findRescued),
      }}
    >
      {children}
    </Context>
  );
}

function createViewCache() {
  const meetings = new Map<string, MeetingListItem[]>(),
    calendars = new Map<string, CalendarView>();
  function seenName(id: string) {
    for (const list of meetings.values()) {
      const meeting = list.find((item) => item.id === id);
      if (meeting) return meeting.name;
    }
    return undefined;
  }
  return { meetings, calendars, seenName };
}

export function useMeetings(where: Where) {
  const { version, gone, session, views } = useApp(),
    key = JSON.stringify(where),
    trash = "view" in where && where.view === "trash";
  const load = useCallback(() => libraryApi.list(JSON.parse(key) as Where), [key]);
  const {
    data,
    error: problem,
    loading,
    reload,
  } = useCachedResource(load, {
    key,
    cache: views.meetings,
    version,
    enabled: session.signedIn,
  });
  const list = data?.filter((m) => trash || !gone.has(m.id)) ?? null;
  const working = list?.some((m) => isWorking(m.status) || !!m.bot) ?? false;
  useEffect(() => {
    if (!working || loading) return;
    const timer = setTimeout(reload, 3000);
    return () => clearTimeout(timer);
  }, [working, loading, reload]);
  return { list, problem, retry: reload };
}
