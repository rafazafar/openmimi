import { useState } from "react";
import type { Summary } from "../../shared/minutes";
import { T } from "../prefs";
import { Icon, IconButton, type IconName } from "../ui";
import { row, toRows, type Kind, type Row } from "./model/document";
import { useMinutesAutosave, type StoreMinutes } from "./useMinutesAutosave";
import { useEditorKeyboard } from "./useEditorKeyboard";
const KINDS = (): [Kind, IconName, string][] => [
  ["heading", "heading", T("Heading", "見出し")],
  ["text", "text", T("Text", "本文")],
  ["bullet", "list", T("Bulleted list", "箇条書き")],
  ["todo", "todo", T("To-do list", "チェックリスト")],
];
/** The minutes as a list of lines, saved a moment after every change. */
export function Editor({
  start,
  at,
  rev,
  onStore,
  onDone,
}: {
  start: Summary;
  at: number | null;
  rev: number;
  onStore: StoreMinutes;
  onDone: () => void;
}) {
  const [title, setTitle] = useState(start.title),
    [rows, setRows] = useState(() => {
      const r = toRows(start);
      return r.length ? r : [row("text")];
    }),
    [on, setOn] = useState<number | null>(at === null ? null : (rows[at]?.key ?? null));
  const { state, markDirty } = useMinutesAutosave(title, rows, start.title, rev, onStore);
  const change = (f: (r: Row[]) => Row[]) => {
    markDirty();
    setRows(f);
  };
  const set = (key: number, x: Partial<Row>) =>
    change((r) => r.map((q) => (q.key === key ? { ...q, ...x } : q)));

  const { box, key, focusEnd } = useEditorKeyboard(rows, at, onDone, change, set);
  const active = rows.find((r) => r.key === on);
  return (
    <div className="doc editing" ref={box}>
      <div className="edit-tools" role="toolbar" aria-label={T("Formatting", "書式")}>
        {KINDS().map(([k, icon, label]) => (
          <IconButton
            key={k}
            icon={icon}
            label={label}
            aria-pressed={active?.kind === k}
            disabled={!active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => active && set(active.key, { kind: k })}
          />
        ))}
        <i />
        <IconButton
          icon="trash"
          label={T("Delete line", "行を削除")}
          disabled={!active}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const i = rows.indexOf(active!),
              next = rows[i + 1] ?? rows[i - 1];
            if (next) focusEnd(next.key);
            change((r) => (r.length > 1 ? r.filter((q) => q !== active) : [row("text")]));
            setOn(next?.key ?? null);
          }}
        />
        <small role="status">
          {state === "saved" ? (
            <>
              <Icon n="cloudCheck" size={14} />
              {T("Saved", "保存済み")}
            </>
          ) : state === "waiting" ? (
            T("Saving…", "保存中…")
          ) : (
            T("Not saved", "保存できませんでした")
          )}
        </small>
      </div>
      <input
        className="doc-title"
        aria-label={T("Title of the minutes", "議事録のタイトル")}
        maxLength={300}
        value={title}
        onChange={(e) => {
          markDirty();
          setTitle(e.target.value);
        }}
        onFocus={() => setOn(null)}
      />
      {rows.map((r, i) => (
        <div key={r.key} className={`block ${r.kind} ${r.done ? "done" : ""}`}>
          {r.kind === "todo" && (
            <input
              type="checkbox"
              checked={r.done}
              aria-label={T("Done", "完了")}
              onChange={() => set(r.key, { done: !r.done })}
            />
          )}
          <textarea
            data-key={r.key}
            rows={1}
            maxLength={5000}
            value={r.text}
            aria-label={KINDS().find(([k]) => k === r.kind)![2]}
            placeholder={r.key === on ? T("Type something", "入力してください") : undefined}
            onFocus={() => setOn(r.key)}
            onChange={(e) => set(r.key, { text: e.target.value })}
            onKeyDown={(e) => key(e, r, i)}
          />
        </div>
      ))}
    </div>
  );
}
