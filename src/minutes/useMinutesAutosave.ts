import { useEffect, useRef, useState, type RefObject } from "react";
import type { Summary } from "../../shared/minutes";
import { toSummary, type Row } from "./model/document";

export type StoreMinutes = (summary: Summary, base: RefObject<number>) => Promise<boolean | "outdated">;

export function useMinutesAutosave(
  title: string,
  rows: Row[],
  initialTitle: string,
  rev: number,
  onStore: StoreMinutes,
) {
  const [state, setState] = useState<"saved" | "waiting" | "failed">("saved");
  const now = useRef({ title, rows }),
    base = useRef(rev),
    dirty = useRef(false);
  now.current = { title, rows };
  const flush = useRef(async () => {
    if (!dirty.current) return;
    dirty.current = false;
    const { title, rows } = now.current;
    const ok = await onStore(toSummary(title || initialTitle, rows), base);
    if (ok === false) dirty.current = true;
    if (!dirty.current || ok === false) setState(ok === false ? "failed" : "saved");
  });
  useEffect(() => {
    if (state !== "waiting") return;
    const t = setTimeout(() => void flush.current(), 900);
    return () => clearTimeout(t);
  }, [title, rows, state]);
  // A lost connection usually comes back, so an edit that could not be saved is tried again.
  useEffect(() => {
    if (state !== "failed") return;
    const t = setTimeout(() => void flush.current(), 8000);
    return () => clearTimeout(t);
  }, [state, rows, title]);
  useEffect(() => {
    if (state === "saved") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [state]);
  useEffect(() => {
    const f = flush.current;
    return () => {
      void f();
    };
  }, []);

  function markDirty() {
    dirty.current = true;
    setState("waiting");
  }
  return { state, markDirty };
}
