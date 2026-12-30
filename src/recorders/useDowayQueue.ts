import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DowayError, lostDowayConnection, type DowayFile } from "../../shared/recorders/protocols/doway";
import type { VerifyDoway } from "../../shared/recorders/providers/doway/adapter";
import type { IngestResult, NormalizedRecording } from "../../shared/recorders/types";
import { T } from "../prefs";
import { useApp } from "../store";
import { bytesLabel, explanation, reconnectHint, uploadError } from "./dowayMessages";
import { fileKey, verifySaved, type Imported } from "./dowaySource";

type Receive = (received: number, total: number, retries: number) => void;
type Task = { project(file: DowayFile): string; cleanup: boolean } | { history: Imported };

export type Transfer = {
  lock(value: boolean): void;
  reconnect(cancel: AbortSignal): Promise<void>;
  read(file: DowayFile, cancel: AbortSignal, progress: Receive): Promise<NormalizedRecording>;
  remove(
    file: DowayFile,
    cancel: AbortSignal,
    progress: Receive,
    verify: VerifyDoway,
    removing: () => void,
  ): Promise<void>;
  save(
    record: NormalizedRecording,
    project: string,
    progress: (fraction: number) => void,
  ): Promise<IngestResult>;
  imported(key: string, id: string, project: string, existing: boolean): void;
};

type Progress = {
  key: string;
  stage: "downloading" | "saving" | "checking" | "verifying" | "deleting";
  number: number;
  total: number;
  cleanup: boolean;
  fraction: number;
  retries: number;
};
type Failure = { key: string; message: string; record?: NormalizedRecording; reconnect: boolean };
type Feedback = { message: string; problem?: boolean; id?: string };

export function useDowayQueue({ read, save, lock, imported, reconnect, remove }: Transfer) {
  const { changed } = useApp();
  const active = useRef<AbortController | null>(null);
  const [progress, report] = useState<Progress>();
  const [failure, fail] = useState<Failure>();
  const [feedback, inform] = useState<Feedback>();
  const [stopping, stop] = useState(false);
  const locked = !!progress || !!failure?.record;
  useLayoutEffect(() => {
    if (!locked) return;
    lock(true);
    return () => lock(false);
  }, [locked, lock]);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );

  async function start(files: DowayFile[], task: Task) {
    if (active.current || !files.length) return;
    const job = new AbortController();
    active.current = job;
    stop(false);
    fail(undefined);
    inform(undefined);
    let touched = false;
    let freed = 0;
    try {
      // Hold at most one recording. A failed upload keeps its original attempt
      // and MP3 in memory. An interrupted Bluetooth read can start again.
      for (const [index, file] of files.entries()) {
        const key = fileKey(file);
        const manual = "history" in task;
        const step = { key, number: index + 1, total: files.length, cleanup: manual || task.cleanup };
        const prior = !manual && failure?.key === key ? failure : undefined;
        const previous = manual ? task.history.get(key) : undefined;
        if (manual && (!previous || previous.inTrash)) return;
        let saved = previous?.id;
        let record = prior?.record;
        let choosing = !!prior?.reconnect;
        let saving: Promise<void> | undefined;
        const update = (stage: Progress["stage"], fraction = 0, retries = 0) => {
          if (active.current === job) report({ ...step, stage, fraction, retries });
        };
        const store = async (copy: NormalizedRecording) => {
          if (!("project" in task)) throw new DowayError("unverified");
          record = copy;
          update("saving");
          touched = true;
          const target = task.project(file);
          const result = await save(copy, target, (fraction) => update("saving", fraction));
          if (!result.id) throw new DowayError("unverified");
          saved = result.id;
          if (active.current === job) imported(key, saved, target, result.status === "existing");
        };
        try {
          if (record) {
            await store(record);
            if (job.signal.aborted) return;
            if (!manual && !task.cleanup) continue;
          }
          const receiving: Receive = (bytes, total, retries) => {
            if (!job.signal.aborted) update(saved ? "checking" : "downloading", bytes / total, retries);
          };
          receiving(0, file.size, choosing ? 1 : 0);
          if (choosing) {
            await reconnect(job.signal);
            choosing = false;
          }
          if (step.cleanup) {
            // Keep one Bluetooth session from the first byte until deletion.
            // A new import uses the same download for saving and comparison.
            const verify: VerifyDoway = async (copy, signal) => {
              if (!saved) {
                saving = store(copy);
                await saving;
              }
              signal.throwIfAborted();
              update("verifying");
              return !!saved && verifySaved(saved, file, copy.externalId, signal);
            };
            await remove(file, job.signal, receiving, verify, () => update("deleting"));
            freed += file.size;
            inform({
              message: T(
                `Freed ${bytesLabel(freed)} on X Note.`,
                `X Note の空き容量が ${bytesLabel(freed)} 増えました。`,
              ),
              id: files.length === 1 ? saved : undefined,
            });
          } else {
            const copy = await read(file, job.signal, receiving);
            if (job.signal.aborted) return;
            await store(copy);
          }
          if (job.signal.aborted) return;
        } catch (error) {
          // A Bluetooth disconnect can win the race with an in-flight upload.
          // Finish that upload before deciding whether a retry is necessary.
          if (saving) await saving.catch(() => undefined);
          if (saved) {
            if (active.current === job && !job.signal.aborted) {
              const reason =
                error instanceof DowayError && error.code === "uncertain"
                  ? T(
                      "Couldn’t confirm deletion. Refresh the recorder list.",
                      "削除を確認できません。録音一覧を更新してください。",
                    )
                  : error instanceof DowayError && error.code === "busy"
                    ? explanation(error)
                    : T(
                        "Couldn’t verify the saved audio. Cleanup stopped.",
                        "保存した音声を確認できないため、削除を中止しました。",
                      );
              inform({
                problem: true,
                message: freed
                  ? T(`Freed ${bytesLabel(freed)}. `, `${bytesLabel(freed)} を削除しました。`) + reason
                  : reason,
              });
            }
            return;
          }
          if (active.current === job && (record || !job.signal.aborted)) {
            const disconnected = !record && (choosing || lostDowayConnection(error));
            const message = record
              ? uploadError(error)
              : disconnected
                ? reconnectHint(error)
                : explanation(error);
            fail({ key, record, message, reconnect: disconnected });
          }
          return;
        }
      }
    } finally {
      if (active.current === job) {
        active.current = null;
        report(undefined);
        stop(false);
      }
      if (touched) changed();
    }
  }
  function cancel() {
    // Abort a read immediately. A server upload must finish before the queue stops.
    stop(true);
    active.current?.abort();
  }
  return {
    start,
    progress,
    failure,
    feedback,
    dismiss: () => inform(undefined),
    clear: () => fail(undefined),
    locked,
    stopping,
    cancel,
  };
}
