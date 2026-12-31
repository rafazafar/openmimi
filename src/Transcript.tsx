import { memo, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type Bookmark, type Color, type Highlight, lineAt } from "../shared/notes";
import { clock, speakerName } from "../shared/transcript";
import type { Meeting, Segment } from "../shared/meetings";
import type { Media } from "./embed";
import { type Kinds, kindItems, Swatches, type Target } from "./Notes";
import { T, words } from "./prefs";
import type { Shown } from "./Translate";
import { Icon, IconButton, Menu, Select } from "./ui";

/** Words picked in one line. A selection over several lines has a part in each. */
export type Part = { idx: number; start: number; quote: string };
export type SpeakerSuggestion = { id?: string; name: string; hint?: string };
type LineActions = {
  onSeek: (t: number) => void;
  onEdit: (idx: number, c: { text: string; speaker: string }) => Promise<boolean>;
  onRename: (speaker: string, name: string, personId?: string | null) => Promise<boolean>;
  onRemoveBookmark: (bookmark: Bookmark) => void;
  onComment: (t: Target) => void;
  onMerge: (idx: number) => void;
  onBookmark: (at: number, kind: string) => void;
  onCopy: (text: string) => void;
};
/** A moment to scroll to. `n` goes up each time, so the same moment can be visited twice. */
export type Jump = { t: number; n: number; idx?: number };
/** What is being searched for, and which hit is the current one. */
export type Seeking = { pattern: RegExp; now: { idx: number; start: number } | null } | null;
type Props = LineActions & {
  m: Meeting;
  speakers: string[];
  suggestions?: SpeakerSuggestion[];
  current: number;
  jump: Jump;
  /** The video view has its own scroll area and an explicit control to resume following. */
  following?: boolean;
  onRead: () => void;
  audio: RefObject<Media | null>;
  locked: boolean;
  lang: string;
  seeking: Seeking;
  kinds: Kinds;
  translation: Shown | null;
  onHighlight: (parts: Part[], color: Color) => void;
  onRecolor: (id: string, color: Color) => void;
  onUnhighlight: (id: string) => void;
};
type Tool = { x: number; top: number; bottom: number; parts: Part[]; at: number; old?: Highlight };

const group = <X, K>(list: X[], key: (x: X) => K) => {
  const map = new Map<K, X[]>();
  for (const x of list) {
    const k = key(x);
    map.set(k, [...(map.get(k) ?? []), x]);
  }
  return map;
};
const NONE: never[] = [];

export function Transcript({
  m,
  speakers,
  current,
  jump,
  following,
  onRead,
  audio,
  seeking,
  translation,
  onHighlight,
  onRecolor,
  onUnhighlight,
  ...rest
}: Props) {
  const list = useRef<HTMLOListElement>(null),
    lastScroll = useRef(0),
    [tool, setTool] = useState<Tool | null>(null),
    { notes, segments } = m;
  useEffect(() => {
    if (following !== undefined) return;
    const touched = () => {
      lastScroll.current = Date.now();
    };
    addEventListener("wheel", touched, { passive: true });
    addEventListener("touchmove", touched, { passive: true });
    return () => {
      removeEventListener("wheel", touched);
      removeEventListener("touchmove", touched);
    };
  }, [following]);
  useEffect(() => {
    const pane = list.current;
    const line = pane?.children[current];
    if (!following || !pane || !line || seeking) return;
    const reveal = (animate: boolean) => {
      if (pane.querySelector("textarea, input") || document.querySelector("[role=menu]")) return;
      const view = pane.getBoundingClientRect(),
        row = line.getBoundingClientRect();
      if (row.top >= view.top && row.bottom <= view.bottom) return;
      pane.scrollBy({
        top: row.top - view.top - Math.max(0, (view.height - row.height) / 2),
        behavior: animate && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
      });
    };
    reveal(true);
    let previous = pane.clientHeight;
    const resize = new ResizeObserver(() => {
      if (pane.clientHeight < previous) reveal(false);
      previous = pane.clientHeight;
    });
    resize.observe(pane);
    return () => resize.disconnect();
  }, [current, following, seeking]);
  useEffect(() => {
    if (following !== undefined) return;
    // Follow playback, but leave the page alone while someone is reading elsewhere or editing.
    if (
      audio.current?.paused !== false ||
      Date.now() - lastScroll.current < 5000 ||
      list.current?.querySelector("textarea")
    )
      return;
    list.current?.children[current]?.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [current, audio, following]);
  useEffect(() => {
    const i =
      jump.idx !== undefined
        ? segments.findIndex((s) => s.idx === jump.idx)
        : jump.n
          ? segments.indexOf(lineAt(segments, jump.t)!)
          : -1;
    if (i >= 0) list.current?.children[i]?.scrollIntoView({ block: "center" });
  }, [jump]);

  // Offers to highlight or comment once words are selected.
  useEffect(() => {
    let timer = 0,
      down = false;
    const look = () => {
      const s = getSelection(),
        box = list.current;
      if (
        down ||
        !s ||
        !box ||
        s.isCollapsed ||
        !s.rangeCount ||
        !box.contains(s.anchorNode) ||
        !box.contains(s.focusNode)
      ) {
        setTool((t) => (t?.old ? t : null));
        return;
      }
      const range = s.getRangeAt(0),
        parts: Part[] = [];
      for (const p of box.querySelectorAll<HTMLElement>("p[data-idx]")) {
        if (!range.intersectsNode(p)) continue;
        const before = document.createRange(),
          inside = document.createRange();
        before.selectNodeContents(p);
        inside.selectNodeContents(p);
        if (p.contains(range.startContainer)) {
          before.setEnd(range.startContainer, range.startOffset);
          inside.setStart(range.startContainer, range.startOffset);
        } else before.collapse(true);
        if (p.contains(range.endContainer)) inside.setEnd(range.endContainer, range.endOffset);
        const raw = inside.toString(),
          quote = raw.trim();
        if (quote)
          parts.push({
            idx: Number(p.dataset.idx),
            start: before.toString().length + raw.indexOf(quote),
            quote,
          });
      }
      if (!parts.length) return setTool(null);
      const b = range.getBoundingClientRect();
      setTool({
        x: b.left + b.width / 2,
        top: b.top,
        bottom: b.bottom,
        parts,
        at: segments.find((x) => x.idx === parts[0]!.idx)?.start ?? 0,
      });
    };
    const soon = () => {
      clearTimeout(timer);
      timer = window.setTimeout(look, 180);
    };
    const press = (e: PointerEvent) => {
        if ((e.target as Element).closest?.(".select-tools")) return;
        down = e.pointerType === "mouse";
        setTool(null);
      },
      lift = () => {
        down = false;
        soon();
      },
      moved = () => setTool(null);
    document.addEventListener("selectionchange", soon);
    document.addEventListener("pointerdown", press);
    document.addEventListener("pointerup", lift);
    addEventListener("scroll", moved, true);
    addEventListener("resize", moved);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", soon);
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("pointerup", lift);
      removeEventListener("scroll", moved, true);
      removeEventListener("resize", moved);
    };
  }, [segments]);
  useEffect(() => {
    if (!tool) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        getSelection()?.empty();
        setTool(null);
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [tool]);
  const done = (f: () => void) => () => {
      f();
      getSelection()?.empty();
      setTool(null);
    },
    touch = matchMedia("(pointer: coarse)").matches;
  const pressed = useRef((h: Highlight, e: HTMLElement) => {
    if (!getSelection()?.isCollapsed) return;
    const b = e.getBoundingClientRect();
    setTool({
      x: b.left + b.width / 2,
      top: b.top,
      bottom: b.bottom,
      parts: [{ idx: h.idx, start: h.start, quote: h.quote }],
      at: h.at,
      old: h,
    });
  });

  const highlights = useMemo(() => group(notes.highlights, (h) => h.idx), [notes]),
    marks = useMemo(() => group(notes.bookmarks, (b) => lineAt(segments, b.at)?.idx), [notes, segments]),
    comments = useMemo(
      () =>
        group(
          notes.comments.filter((c) => c.at !== null),
          (c) => lineAt(segments, c.at!)?.idx,
        ),
      [notes, segments],
    );
  const read = () => {
    const pane = list.current;
    if (following && m.timed !== false && pane && pane.scrollHeight > pane.clientHeight) onRead();
  };
  return (
    <>
      <ol
        className="transcript"
        ref={list}
        onWheel={(event) => {
          if (event.deltaY) read();
        }}
        onTouchMove={read}
        onPointerDown={(event) => {
          if (
            event.target === event.currentTarget &&
            event.nativeEvent.offsetX >= event.currentTarget.clientWidth
          )
            read();
        }}
        onKeyDown={(event) => {
          if (event.target instanceof Element && event.target.closest("input, textarea, select")) return;
          if (["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) read();
        }}
      >
        {segments.map((s, i) => (
          <Line
            timed={m.timed !== false}
            plays={m.stored || !!m.link}
            key={s.idx}
            s={s}
            first={i === 0}
            name={speakerName(m.speakers, s.speaker, words())}
            tone={speakers.indexOf(s.speaker) % 6}
            now={i === current}
            names={m.speakers}
            speakers={speakers}
            highlights={highlights.get(s.idx) ?? NONE}
            marks={marks.get(s.idx) ?? NONE}
            comments={comments.get(s.idx)?.length ?? 0}
            pattern={seeking?.pattern ?? null}
            hit={seeking?.now?.idx === s.idx ? seeking.now.start : -1}
            onPress={pressed.current}
            translated={translation?.lines[s.idx] === s.text ? undefined : translation?.lines[s.idx]}
            only={translation?.only ?? false}
            {...rest}
          />
        ))}
      </ol>
      {tool &&
        createPortal(
          <div
            className="select-tools"
            role="toolbar"
            aria-label={T("Selected words", "選択した文章")}
            style={{
              left: Math.min(innerWidth - 150, Math.max(150, tool.x)),
              top: touch || tool.top < 110 ? tool.bottom + 10 : tool.top - 48,
            }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {!rest.locked && (
              <>
                <Swatches
                  value={tool.old?.color}
                  onPick={(c) =>
                    done(() => (tool.old ? onRecolor(tool.old.id, c) : onHighlight(tool.parts, c)))()
                  }
                />
                {tool.old && (
                  <IconButton
                    icon="trash"
                    size={16}
                    label={T("Remove highlight", "ハイライトを解除")}
                    onClick={done(() => onUnhighlight(tool.old!.id))}
                  />
                )}
                <i />
              </>
            )}
            <IconButton
              icon="comment"
              size={16}
              label={T("Comment", "コメント")}
              onClick={done(() =>
                rest.onComment({
                  at: tool.at,
                  quote: tool.parts
                    .map((p) => p.quote)
                    .join(" ")
                    .slice(0, 300),
                }),
              )}
            />
            <IconButton
              icon="copy"
              size={16}
              label={T("Copy", "コピー")}
              onClick={done(() => rest.onCopy(tool.parts.map((p) => p.quote).join("\n")))}
            />
          </div>,
          document.body,
        )}
    </>
  );
}

/** Draws a line with its highlights and search hits, which may overlap. */
function marked(
  text: string,
  highlights: Highlight[],
  pattern: RegExp | null,
  hit: number,
  onPress: (h: Highlight, e: HTMLElement) => void,
): ReactNode {
  const found = pattern
    ? [...text.matchAll(pattern)].map((x) => ({ from: x.index, to: x.index + x[0].length }))
    : [];
  if (!highlights.length && !found.length) return text;
  const cuts = [
    ...new Set([
      0,
      text.length,
      ...highlights.flatMap((h) => [h.start, h.start + h.quote.length]),
      ...found.flatMap((f) => [f.from, f.to]),
    ]),
  ]
    .filter((x) => x <= text.length)
    .sort((a, b) => a - b);
  return cuts.slice(0, -1).map((from, i) => {
    const part = text.slice(from, cuts[i + 1]),
      h = highlights.find((x) => x.start <= from && from < x.start + x.quote.length),
      f = found.find((x) => x.from <= from && from < x.to);
    const inner = f ? <mark className={`found ${f.from === hit ? "at" : ""}`}>{part}</mark> : part;
    return h ? (
      <mark key={from} className={`hl c-${h.color}`} onClick={(e) => onPress(h, e.currentTarget)}>
        {inner}
      </mark>
    ) : (
      <span key={from}>{inner}</span>
    );
  });
}

const canPoint = matchMedia("(hover: hover)").matches;
/** `lang` is only here so that a change of interface language redraws the line. */
type LineProps = LineActions & {
  timed: boolean;
  plays: boolean;
  s: Segment;
  first: boolean;
  name: string;
  tone: number;
  now: boolean;
  names: Record<string, string>;
  speakers: string[];
  suggestions?: SpeakerSuggestion[];
  locked: boolean;
  lang: string;
  highlights: Highlight[];
  marks: Bookmark[];
  comments: number;
  pattern: RegExp | null;
  hit: number;
  kinds: Kinds;
  /** The same line in another language, and whether it stands in for the original. */ translated:
    string | undefined;
  only: boolean;
  onPress: (h: Highlight, e: HTMLElement) => void;
};
const Line = memo(function Line({
  timed,
  plays,
  s,
  first,
  name,
  tone,
  now,
  names,
  speakers,
  suggestions = [],
  locked,
  highlights,
  marks,
  comments,
  pattern,
  hit,
  kinds,
  translated,
  only,
  onPress,
  onSeek,
  onEdit,
  onRename,
  onComment,
  onMerge,
  onBookmark,
  onRemoveBookmark,
  onCopy,
}: LineProps) {
  const [editing, setEditing] = useState<{ text: string; speaker: string } | null>(null),
    [renaming, setRenaming] = useState<string | null>(null),
    [activePick, setActivePick] = useState(0),
    [near, setNear] = useState(!canPoint);
  const query = renaming?.trim().toLowerCase() ?? "";
  const matches = useMemo(() => {
    if (renaming === null) return [];
    const seen = new Set<string>();
    return suggestions
      .filter((item) => {
        const key = item.name.trim().toLowerCase();
        if (!key || seen.has(key)) return false;
        if (query && !key.includes(query)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 8);
  }, [renaming, query, suggestions]);
  const saveName = async (chosen?: { name: string; id?: string }) => {
    const n = (chosen?.name ?? renaming)?.trim();
    setRenaming(null);
    if (n && (n !== name || chosen?.id)) await onRename(s.speaker, n, chosen?.id ?? null);
  };
  const open = () => {
      if (!locked) setEditing({ text: s.text, speaker: s.speaker });
    },
    comment = () => onComment({ at: s.start, quote: s.text.slice(0, 300) });
  return (
    <li
      className={`tone-${tone} ${now ? "now" : ""}`}
      onPointerEnter={() => setNear(true)}
      onFocus={() => setNear(true)}
    >
      <div className="who">
        <span className="face initial" aria-hidden="true">
          {Array.from(name)[0]?.toUpperCase()}
        </span>
        {renaming !== null ? (
          <span className="speaker-combo">
            <input
              className="speaker"
              role="combobox"
              aria-expanded={matches.length > 0}
              aria-autocomplete="list"
              aria-label={T(
                "Speaker name, used for all of their lines",
                "話者名（この話者のすべての発言に反映）",
              )}
              autoFocus
              maxLength={80}
              value={renaming}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setRenaming(e.target.value);
                setActivePick(0);
              }}
              onBlur={() => void saveName()}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "ArrowDown" && matches.length) {
                  e.preventDefault();
                  setActivePick((i) => (i + 1) % matches.length);
                } else if (e.key === "ArrowUp" && matches.length) {
                  e.preventDefault();
                  setActivePick((i) => (i - 1 + matches.length) % matches.length);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const exact = matches.find((x) => x.name.toLowerCase() === query);
                  void saveName(exact ?? (matches[activePick] && query ? matches[activePick] : undefined));
                } else if (e.key === "Escape") {
                  setRenaming(null);
                }
              }}
            />
            {matches.length > 0 && (
              <ul className="speaker-menu" role="listbox" aria-label={T("Known people", "登録済みの話者")}>
                {matches.map((item, idx) => (
                  <li key={`${item.id ?? ""}:${item.name}`} role="option" aria-selected={idx === activePick}>
                    <button
                      type="button"
                      className={idx === activePick ? "active" : ""}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        void saveName(item);
                      }}
                    >
                      <span>{item.name}</span>
                      {item.hint && <small>{item.hint}</small>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </span>
        ) : (
          <button
            type="button"
            className="speaker"
            disabled={locked}
            title={T("Rename this speaker everywhere", "この話者の名前をまとめて変更")}
            onClick={() => setRenaming(name)}
          >
            {name}
          </button>
        )}
        {timed && (
          <button
            type="button"
            disabled={!plays}
            className="time"
            onClick={() => onSeek(s.start)}
            aria-label={T(`Play from ${clock(s.start)}`, `${clock(s.start)} から再生`)}
          >
            {clock(s.start)}
          </button>
        )}
        {marks.map((b) => {
          const k = kinds.of(b.kind),
            at = clock(b.at);
          const action = locked
            ? T(`Play from ${at}`, `${at} から再生`)
            : T(`Remove bookmark at ${at}`, `${at} のブックマークを削除`);
          const label = [action, k.name, b.note].filter(Boolean).join(" · ");
          return (
            <button
              key={b.id}
              type="button"
              className={`flag c-${k.color}`}
              title={label}
              aria-label={label}
              onClick={() => (locked ? onSeek(b.at) : onRemoveBookmark(b))}
            >
              <Icon n="mark" size={14} solid />
            </button>
          );
        })}
        {comments > 0 && (
          <button
            type="button"
            className="talked"
            aria-label={T(`${comments} comments`, `コメント${comments}件`)}
            onClick={() => onComment(null)}
          >
            <Icon n="comment" size={14} />
            {comments}
          </button>
        )}
        {near && !editing && (
          <span className="line-tools">
            <IconButton
              icon="comment"
              size={16}
              className="wide-only"
              label={T("Comment", "コメント")}
              onClick={comment}
            />
            {!locked && (
              <IconButton
                icon="edit"
                size={16}
                className="wide-only"
                label={T(`Edit line at ${clock(s.start)}`, `${clock(s.start)} の行を編集`)}
                onClick={open}
              />
            )}
            <Menu
              label={T("Line", "行")}
              items={[
                !locked && { label: T("Edit", "編集"), icon: "edit", run: open },
                { label: T("Comment", "コメント"), icon: "comment", run: comment },
                { label: T("Copy", "コピー"), icon: "copy", run: () => onCopy(s.text) },
                !locked &&
                  !first && {
                    label: T("Merge with line above", "上の行と結合"),
                    icon: "merge",
                    run: () => onMerge(s.idx),
                  },
                ...(locked || !timed || !plays
                  ? []
                  : [
                      null,
                      { head: T("Bookmark", "ブックマーク") },
                      ...kindItems(kinds, (k) => onBookmark(s.start, k)),
                    ]),
              ]}
            >
              <IconButton icon="more" size={16} label={T("More for this line", "この行のメニュー")} />
            </Menu>
          </span>
        )}
      </div>
      {editing ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (await onEdit(s.idx, editing)) setEditing(null);
          }}
        >
          <textarea
            aria-label={T("Transcript text", "文字起こしの本文")}
            autoFocus
            required
            maxLength={20000}
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") setEditing(null);
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form!.requestSubmit();
            }}
          />
          <Select
            aria-label={T("Speaker of this line", "この行の話者")}
            value={editing.speaker}
            onChange={(speaker) => setEditing({ ...editing, speaker })}
            options={speakers.map((x) => [x, speakerName(names, x, words())] as const)}
          />
          <button type="button" className="button" onClick={() => setEditing(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary">{T("Save", "保存")}</button>
        </form>
      ) : (
        <>
          {!(only && translated) && (
            <p data-idx={s.idx} onDoubleClick={open}>
              {marked(s.text, highlights, pattern, hit, onPress)}
            </p>
          )}
          {translated && (
            <p className={only ? "" : "translated"} onDoubleClick={open}>
              {translated}
            </p>
          )}
        </>
      )}
    </li>
  );
});
