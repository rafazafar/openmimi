import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Connection, PlaudPage, RecordedMeeting } from "../../shared/recorders/connections";
import { clock } from "../../shared/transcript";
import { plaudRecordings } from "../api/recorders";
import { length, T, when } from "../prefs";
import { useDestinations } from "../projectChoices";
import { useApp } from "../store";
import { Icon } from "../ui";
import { RecordingLibrary } from "./RecordingLibrary";
import { plaudProblem, usePlaudQueue, type CloudFile } from "./usePlaudQueue";

type Props = { source: Connection; disabled: boolean; lock(value: boolean): void; close(): void };
const fileKey = (file: CloudFile) => file.id;
function describe(file: CloudFile) {
  const primary = file.name || T("Plaud recording", "Plaud の録音");
  const time = typeof file.createdAt === "string" ? Date.parse(file.createdAt) : file.createdAt;
  const secondary = time && Number.isFinite(new Date(time).getTime()) ? when(time) : "";
  return {
    title: secondary ? primary + " · " + secondary : primary,
    primary,
    secondary,
    value: file.durationSeconds != null ? clock(file.durationSeconds) : "—",
  };
}

function useCloudFiles({ id, revision }: Connection) {
  const { changed } = useApp();
  const [items, setItems] = useState<CloudFile[]>([]);
  const [next, setNext] = useState<PlaudPage>();
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState("");
  const pages = useRef(1);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(
    async (more?: PlaudPage) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setRefreshing(true);
      setError("");
      try {
        // Refresh the same number of pages, with fresh cursors from Plaud.
        const batch = new Map<string, CloudFile>();
        const count = more ? 1 : pages.current;
        let page: PlaudPage | undefined = more ?? { page: 1 };
        let loaded = 0;
        while (page && loaded < count) {
          const data = await plaudRecordings(
            { id, revision },
            page,
            AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
          );
          if (controller.signal.aborted) return;
          for (const file of data.items) batch.set(file.id, file);
          page = data.next;
          loaded++;
        }
        pages.current = more ? pages.current + 1 : loaded;
        setItems((old) => {
          if (!more) return [...batch.values()];
          const combined = new Map(old.map((file) => [file.id, file]));
          for (const file of batch.values()) combined.set(file.id, file);
          return [...combined.values()];
        });
        setNext(page);
      } catch (reason) {
        if (!controller.signal.aborted) {
          // The server can mark a connection for sign-in while it reads the list.
          changed();
          setError(
            plaudProblem(reason) ??
              T(
                "Couldn’t load Plaud recordings. Refresh to try again.",
                "Plaud の録音を読み込めません。一覧を更新してください。",
              ),
          );
        }
      } finally {
        if (request.current === controller) {
          request.current = null;
          setRefreshing(false);
        }
      }
    },
    [id, revision, changed],
  );

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  const history = useMemo(() => {
    const history = new Map<string, RecordedMeeting>();
    for (const file of items) if (file.meeting) history.set(file.id, file.meeting);
    return history;
  }, [items]);
  function saved(key: string, meeting: RecordedMeeting) {
    setItems((old) => old.map((file) => (file.id === key ? { ...file, meeting } : file)));
  }
  return { items, history, saved, refreshing, error, load, next };
}

export default function PlaudLibrary({ source, disabled, lock, close }: Props) {
  const projects = useDestinations();
  const { loadFolders, changed } = useApp();
  const { items, history, saved, refreshing, error, load, next } = useCloudFiles(source);
  const queue = usePlaudQueue(source, lock, saved);
  const syncing = source.status === "syncing";
  const reconnect = source.status === "needs_reconnect";
  const syncTime = source.lastSyncSummary?.at;
  const displayedSync = useRef(syncTime);
  const importing = !!queue.progress;
  useEffect(() => {
    // A late catalog update must not replace a batch while its individual jobs finish.
    if (importing || syncing || reconnect || displayedSync.current === syncTime) return;
    displayedSync.current = syncTime;
    void load();
  }, [importing, syncing, reconnect, syncTime, load]);
  useEffect(() => {
    void loadFolders().catch(() => undefined);
  }, [loadFolders]);

  return (
    <RecordingLibrary<CloudFile>
      className="plaud-library"
      recorder={source.label}
      provider={source.provider}
      backLabel={T("Back to Plaud", "Plaud に戻る")}
      close={close}
      error={reconnect ? plaudProblem("invalid_grant")! : error}
      refresh={() => {
        queue.clear();
        changed();
        void load();
      }}
      refreshing={refreshing}
      more={next ? () => void load(next) : undefined}
      disabled={disabled || syncing || reconnect}
      items={items}
      projects={projects}
      history={history}
      defaultProject={source.folderId ?? ""}
      fileKey={fileKey}
      describe={describe}
      column={T("Duration", "長さ")}
      total={(files) =>
        files.every((f) => f.durationSeconds != null)
          ? length(files.reduce((sum, f) => sum + (f.durationSeconds ?? 0), 0))
          : ""
      }
      restored={saved}
      {...queue}
      failure={reconnect ? undefined : queue.failure}
      description={
        !reconnect &&
        (syncing || source.autoSync) && (
          <p className="plaud-schedule" role="status">
            <Icon n="clock" size={16} />
            {syncing
              ? T(
                  "Syncing with Plaud. You can import when the sync finishes.",
                  "Plaud と同期中です。完了後に取り込めます。",
                )
              : T("Auto-sync includes unselected recordings.", "選択していない録音も自動同期の対象です。")}
          </p>
        )
      }
      emptyLabel={
        refreshing
          ? T("Loading recordings…", "録音を読み込み中…")
          : T(
              "No recordings in Plaud Cloud. Check Cloud Sync in the Plaud app, then refresh.",
              "Plaud Cloud に録音がありません。Plaud アプリでクラウド同期を確認し、一覧を更新してください。",
            )
      }
    />
  );
}
