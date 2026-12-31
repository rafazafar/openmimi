import { SearchInput } from "./SearchInput";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Meeting } from "../shared/meetings";
import { meetingsApi } from "./api/meetings";
import { message, T } from "./prefs";
import { useApp } from "./store";
import type { Seeking } from "./Transcript";
import { IconButton } from "./ui";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type Change = { idx: number; was: string; text: string };

/** Finds words in the transcript and replaces them. `onSeeking` tells the transcript what to mark. */
export function FindPanel({
  m,
  edits,
  initial = "",
  onSeeking,
  onReload,
  onClose,
}: {
  m: Meeting;
  edits: boolean;
  initial?: string;
  onSeeking: (s: Seeking, start: number | null) => void;
  onReload: () => Promise<unknown>;
  onClose: () => void;
}) {
  const { say } = useApp(),
    [q, setQ] = useState(initial),
    [by, setBy] = useState(""),
    [exact, setExact] = useState(false),
    [at, setAt] = useState(0),
    [busy, setBusy] = useState(false),
    first = useRef<HTMLInputElement>(null);
  const pattern = useMemo(() => (q ? new RegExp(escape(q), exact ? "gu" : "giu") : null), [q, exact]);
  const hits = useMemo(
    () =>
      pattern
        ? m.segments.flatMap((s) =>
            [...s.text.matchAll(pattern)].map((x) => ({
              idx: s.idx,
              start: x.index,
              length: x[0].length,
              line: s,
            })),
          )
        : [],
    [pattern, m.segments],
  );
  const i = hits.length ? Math.min(at, hits.length - 1) : -1,
    hit = hits[i],
    place = hit ? `${hit.idx}.${hit.start}` : "";
  useEffect(() => {
    onSeeking(pattern && { pattern, now: hit ?? null }, hit?.line.start ?? null);
  }, [pattern, place]);
  useEffect(() => {
    first.current?.focus();
    return () => onSeeking(null, null);
  }, []);
  const step = (n: number) => {
    if (hits.length) setAt((i + n + hits.length) % hits.length);
  };
  const store = async (lines: Change[], done: (n: number) => void) => {
    setBusy(true);
    try {
      done(await meetingsApi.changeLines(m.id, lines));
    } catch (e) {
      say(message(e), true);
    }
    await onReload();
    setBusy(false);
  };
  const one = () => {
    if (hit)
      void store(
        [
          {
            idx: hit.idx,
            was: hit.line.text,
            text: hit.line.text.slice(0, hit.start) + by + hit.line.text.slice(hit.start + hit.length),
          },
        ],
        (n) => {
          if (!n)
            say(T("That line was changed in the meantime.", "その行は別の場所で変更されました。"), true);
        },
      );
  };
  const all = () => {
    const lines = m.segments.flatMap((s): Change[] => {
        const text = s.text.replace(pattern!, () => by);
        return text === s.text ? [] : [{ idx: s.idx, was: s.text, text }];
      }),
      count = hits.length;
    void store(lines, (n) =>
      say(
        T(`Replaced ${count} in ${n} ${n === 1 ? "line" : "lines"}.`, `${n}行の${count}か所を置換しました。`),
        false,
        {
          label: T("Undo", "元に戻す"),
          run: () =>
            void store(
              lines.map((l) => ({ idx: l.idx, was: l.text, text: l.was })),
              () => say(T("Restored.", "元に戻しました。")),
            ),
        },
      ),
    );
  };
  return (
    <form
      className="find-panel"
      role="search"
      aria-label={T("Find & replace", "検索と置換")}
      onSubmit={(e) => {
        e.preventDefault();
        step(1);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
        if (e.key === "Enter" && e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          step(-1);
        }
      }}
    >
      <div>
        <SearchInput
          plain
          ref={first}

          value={q}
          label={T("Find", "検索")}
          placeholder={T("Find in transcript", "文字起こしを検索")}
          onChange={(value) => {
            setQ(value);
            setAt(0);
          }}
        />
        <small role="status">{q ? `${i + 1}/${hits.length}` : ""}</small>
        <IconButton
          icon="up"
          size={14}
          label={T("Previous", "前へ")}
          disabled={!hits.length}
          onClick={() => step(-1)}
        />
        <IconButton
          icon="down"
          size={14}
          label={T("Next", "次へ")}
          disabled={!hits.length}
          onClick={() => step(1)}
        />
        <IconButton icon="x" size={14} label={T("Close", "閉じる")} onClick={onClose} />
      </div>
      {edits && (
        <div>
          <input
            value={by}
            maxLength={1000}
            aria-label={T("Replace with", "置換後の文字列")}
            placeholder={T("Replace with", "置換後の文字列")}
            onChange={(e) => setBy(e.target.value)}
          />
          <button type="button" className="button" disabled={!hit || busy} onClick={one}>
            {T("Replace", "置換")}
          </button>
          <button type="button" className="button" disabled={!hit || busy} onClick={all}>
            {T("Replace all", "すべて置換")}
          </button>
        </div>
      )}
      <label>
        <input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} />
        {T("Match case", "大文字と小文字を区別")}
      </label>
    </form>
  );
}
