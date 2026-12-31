import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Connection, PlaudRecordings, RecordedMeeting } from "../../shared/recorders/connections";
import { importPlaudFile, recorderRequest } from "../api/recorders";
import { ApiError } from "../api/transport";
import { T } from "../prefs";
import { useApp } from "../store";
import { waitForImport, type Report } from "./model/sync";
import type { LibraryFailure, LibraryFeedback, LibraryProgress } from "./RecordingLibrary";

export type CloudFile = PlaudRecordings["items"][number];
export function plaudProblem(error: unknown) {
  const code = error instanceof ApiError ? error.code : error;
  switch (code) {
    case "sync_in_progress":
      return T(
        "Plaud is busy. Refresh after the sync finishes.",
        "Plaud は同期中です。完了後に一覧を更新してください。",
      );
    case "configuration_changed":
    case "stale_connection":
    case "connection_not_found":
      return T(
        "The connection changed. Open the recording list again.",
        "接続が変更されました。録音一覧を開き直してください。",
      );
    case "destination":
    case "destination_forbidden":
      return T("Choose a project you can edit.", "編集できるプロジェクトを選択してください。");
    case "reconnect":
    case "invalid_grant":
      return T("Go back and reconnect Plaud.", "前の画面で Plaud を再接続してください。");
    case "rate_limited":
      return T("Plaud is busy. Try again in a few minutes.", "数分後にもう一度お試しください。");
    default:
      return undefined;
  }
}

/** Send one file at a time. The worker finishes the current file even if this page closes. */
export function usePlaudQueue(
  source: Connection,
  lock: (value: boolean) => void,
  saved: (key: string, meeting: RecordedMeeting) => void,
) {
  const { changed } = useApp();
  const active = useRef<AbortController | null>(null);
  const stop = useRef(false);
  const [stopping, setStopping] = useState(false);
  const [progress, report] = useState<LibraryProgress>();
  const [failure, fail] = useState<LibraryFailure>();
  const [feedback, inform] = useState<LibraryFeedback>();
  const running = !!progress;
  useLayoutEffect(() => {
    if (!running) return;
    lock(true);
    return () => lock(false);
  }, [running, lock]);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );

  async function onImport(files: CloudFile[], project: (file: CloudFile) => string) {
    if (active.current || !files.length) return;
    const controller = new AbortController();
    active.current = controller;
    stop.current = false;
    fail(undefined);
    inform(undefined);
    let imported = 0,
      existing = 0;
    let last: string | undefined;
    try {
      for (const [i, file] of files.entries()) {
        if (stop.current || controller.signal.aborted) break;
        const key = file.id;
        report({
          key,
          number: i + 1,
          total: files.length,
          stage: "importing",
          label: T("Importing", "取り込み中"),
          stopLabel: i < files.length - 1 ? T("Stop after this file", "この録音の後で停止") : undefined,
        });
        let submitted = false;
        try {
          const { job } = await importPlaudFile(source, { fileId: key, folderId: project(file) || null });
          submitted = true;
          const result = await waitForImport(() => {
            controller.signal.throwIfAborted();
            return recorderRequest<Report>(
              "/jobs/" + job,
              undefined,
              AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
            );
          });
          if (controller.signal.aborted) return;
          if (result.state === "background") {
            inform({
              message: T(
                "This file is still importing. Refresh later to check it.",
                "取り込み中です。後で一覧を更新してください。",
              ),
              problem: true,
            });
            return;
          }
          submitted = false;
          if (result.state === "failed") throw result.code;
          const item = result.items[0];
          if (!item?.id || !["created", "enriched", "existing"].includes(item.status)) {
            fail({
              key,
              message:
                item?.status === "existing"
                  ? T(
                      "This recording changed. Refresh the list.",
                      "録音が変更されました。一覧を更新してください。",
                    )
                  : T(
                      "No audio, transcript or notes are available yet. Check Plaud and retry.",
                      "音声、文字起こし、メモがありません。Plaud で確認して再試行してください。",
                    ),
            });
            return;
          }
          last = item.id;
          if (item.status === "existing") existing++;
          else imported++;
          saved(key, { id: item.id, folderId: item.folderId ?? null });
        } catch (error) {
          if (!controller.signal.aborted)
            fail({
              key,
              message:
                plaudProblem(error) ??
                (submitted
                  ? T(
                      "Couldn’t check the import. Refresh the list before trying again.",
                      "結果を確認できません。一覧を更新してください。",
                    )
                  : T(
                      "Couldn’t import this recording. Try again.",
                      "この録音を取り込めませんでした。再試行してください。",
                    )),
            });
          return;
        }
      }
      if (!controller.signal.aborted)
        inform({
          id: imported + existing === 1 ? last : undefined,
          message: [
            imported &&
              T(
                imported === 1 ? "1 recording imported" : imported + " recordings imported",
                imported + " 件取り込みました",
              ),
            existing && T(existing + " already imported", existing + " 件は取り込み済みです"),
          ]
            .filter(Boolean)
            .join(" · "),
        });
    } finally {
      if (active.current === controller) {
        active.current = null;
        report(undefined);
        setStopping(false);
        changed();
      }
    }
  }
  return {
    onImport,
    stopping,
    progress,
    feedback,
    failure,
    clear: () => fail(undefined),
    dismiss: () => inform(undefined),
    cancel() {
      stop.current = true;
      setStopping(true);
    },
  };
}
