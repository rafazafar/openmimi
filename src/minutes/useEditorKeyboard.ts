import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { type Row, joinLine, splitLine } from "./model/document";
export function useEditorKeyboard(
  rows: Row[],
  at: number | null,
  onDone: () => void,
  change: (fn: (rows: Row[]) => Row[]) => void,
  set: (key: number, fields: Partial<Row>) => void,
) {
  const box = useRef<HTMLDivElement>(null);
  const focus = useRef<{ key: number; offset: number | "end" } | null>(
    at !== null && rows[at] ? { key: rows[at].key, offset: "end" } : null,
  );
  function focusEnd(key: number) {
    focus.current = { key, offset: "end" };
  }
  useLayoutEffect(() => {
    const f = focus.current;
    if (!f) return;
    focus.current = null;
    const el = box.current?.querySelector<HTMLTextAreaElement>(`[data-key="${f.key}"]`);
    el?.focus();
    const to = f.offset === "end" ? (el?.value.length ?? 0) : f.offset;
    el?.setSelectionRange(to, to);
  });
  const key = (e: KeyboardEvent<HTMLTextAreaElement>, r: Row, i: number) => {
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget,
      start = el.selectionStart,
      end = el.selectionEnd;
    if (e.key === "Escape") {
      e.preventDefault();
      onDone();
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      // Enter on an empty list line ends the list, as in any editor.
      if (!r.text && r.kind !== "text") return set(r.key, { kind: "text" });

      const split = splitLine(rows, r, start, end);
      focus.current = { key: split.next.key, offset: 0 };
      change(() => split.rows);
    }
    if (e.key === "Backspace" && start === 0 && end === 0) {
      if (r.kind !== "text") {
        e.preventDefault();
        return set(r.key, { kind: "text" });
      }

      const joined = joinLine(rows, i);
      if (!joined) return;
      e.preventDefault();
      focus.current = joined.focus;
      change(() => joined.rows);
    }
    if (e.key === "ArrowUp" && start === 0 && rows[i - 1]) {
      e.preventDefault();
      box.current?.querySelector<HTMLTextAreaElement>(`[data-key="${rows[i - 1]!.key}"]`)?.focus();
    }
    if (e.key === "ArrowDown" && end === r.text.length && rows[i + 1]) {
      e.preventDefault();
      box.current?.querySelector<HTMLTextAreaElement>(`[data-key="${rows[i + 1]!.key}"]`)?.focus();
    }
  };

  return { box, key, focusEnd };
}
