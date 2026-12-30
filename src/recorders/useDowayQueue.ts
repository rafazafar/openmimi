import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { lostDowayConnection, type DowayFile } from "../../shared/recorders/protocols/doway";
import type { IngestResult, NormalizedRecording } from "../../shared/recorders/types";
import { useApp } from "../store";
import { explanation, reconnectHint, uploadError } from "./dowayMessages";
import { fileKey } from "./dowaySource";

export type Transfer = {
  lock(value: boolean): void;
  reconnect(cancel: AbortSignal): Promise<void>;
  read(
    file: DowayFile,
    cancel: AbortSignal,
    progress: (received: number, total: number, retries: number) => void,
  ): Promise<NormalizedRecording>;
  save(
    record: NormalizedRecording,
    project: string,
    progress: (fraction: number) => void,
  ): Promise<IngestResult>;
  imported(key: string, id: string, project: string, existing: boolean): void;
};

type Progress = {
  key: string;
  stage: "downloading" | "saving";
  number: number;
  total: number;
  fraction: number;
  retries: number;
};
type Failure = { key: string; message: string; record?: NormalizedRecording; reconnect: boolean };

export function useDowayQueue({ read, save, lock, imported, reconnect }: Transfer) {
  const { changed } = useApp();
  const active = useRef<AbortController | null>(null);
  const [progress, report] = useState<Progress>();
  const [failure, fail] = useState<Failure>();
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

  async function start(files: DowayFile[], project: (file: DowayFile) => string) {
    if (active.current || !files.length) return;
    const job = new AbortController();
    active.current = job;
    stop(false);
    fail(undefined);
    let touched = false;
    try {
      // Hold at most one recording. A failed upload keeps its original attempt
      // and MP3 in memory. An interrupted Bluetooth read can start again.
      for (const [index, file] of files.entries()) {
        const key = fileKey(file);
        const step = { key, number: index + 1, total: files.length };
        const prior = failure?.key === key ? failure : undefined;
        let record = prior?.record;
        let choosing = !!prior?.reconnect;
        try {
          if (!record) {
            const receiving = (bytes: number, total: number, retries: number) => {
              if (!job.signal.aborted)
                report({ ...step, stage: "downloading", fraction: bytes / total, retries });
            };
            receiving(0, file.size, choosing ? 1 : 0);
            if (choosing) {
              await reconnect(job.signal);
              choosing = false;
            }
            record = await read(file, job.signal, receiving);
            if (job.signal.aborted) return;
          }
          const sending = (fraction: number) => {
            if (active.current === job) report({ ...step, stage: "saving", fraction, retries: 0 });
          };
          sending(0);
          touched = true;
          const target = project(file);
          const result = await save(record, target, sending);
          if (active.current !== job || !result.id) return;
          imported(key, result.id, target, result.status === "existing");
          if (job.signal.aborted) return;
        } catch (error) {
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
  return { start, progress, failure, clear: () => fail(undefined), locked, stopping, cancel };
}
