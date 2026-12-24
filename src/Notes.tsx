import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import {
  type Attachment,
  type Bookmark,
  type BookmarkKind,
  BUILT_IN_KINDS,
  type Color,
  COLORS,
  type Comment,
  type Highlight,
  lineAt,
  lineOf,
  MAX_ATTACHMENT,
  MAX_KINDS,
} from "../shared/notes";
import { clock, speakerName } from "../shared/transcript";
import type { Meeting } from "../shared/meetings";
import { notesApi } from "./api/notes";
import { meetingsApi } from "./api/meetings";
import { Confirm } from "./Confirm";
import { Avatar } from "./people";
import { message, size, T, TT, when, words } from "./prefs";
import { useApp } from "./store";
import { Dialog, go, Icon, IconButton, Menu, type MenuItem } from "./ui";

export const colorName = (c: Color) =>
  ({
    red: T("Red", "赤"),
    orange: T("Orange", "オレンジ"),
    yellow: T("Yellow", "黄"),
    green: T("Green", "緑"),
    blue: T("Blue", "青"),
    purple: T("Purple", "紫"),
  })[c];
export const Swatches = ({
  value,
  onPick,
  hold,
}: {
  value?: Color;
  onPick: (c: Color) => void;
  hold?: boolean;
}) => (
  <span className="swatches" role="group" aria-label={T("Color", "色")}>
    {COLORS.map((c) => (
      <button
        key={c}
        type="button"
        className={`c-${c}`}
        aria-pressed={c === value}
        aria-label={colorName(c)}
        title={colorName(c)}
        onMouseDown={hold ? (e) => e.preventDefault() : undefined}
        onClick={() => onPick(c)}
      />
    ))}
  </span>
);
const Flag = ({ color, size = 16 }: { color: Color; size?: number }) => (
  <span className={`flag c-${color}`}>
    <Icon n="mark" size={size} solid />
  </span>
);

/* ---------- bookmarks ---------- */
const builtIn = (): BookmarkKind[] => BUILT_IN_KINDS.map((k) => ({ ...k, name: TT(k.name) }));
/** Every kind of bookmark this workspace has. */
export function useKinds() {
  const { version, session } = useApp(),
    [custom, setCustom] = useState<BookmarkKind[]>([]),
    [problem, setProblem] = useState("");
  useEffect(() => {
    if (!session.signedIn) return;
    let stale = false;
    notesApi.kinds().then(
      (k) => {
        if (!stale) {
          setCustom(k);
          setProblem("");
        }
      },
      (e) => {
        if (!stale) setProblem(message(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [version, session.signedIn]);
  const all = [...builtIn(), ...custom];
  return { all, custom, problem, of: (id: string) => all.find((k) => k.id === id) ?? all[0]! };
}
export type Kinds = ReturnType<typeof useKinds>;
export const kindItems = (kinds: Pick<Kinds, "all">, run: (id: string) => void, now?: string): MenuItem[] =>
  kinds.all.map((k) => ({
    label: k.name,
    icon: "mark",
    tint: k.color,
    on: now === undefined ? undefined : k.id === now,
    run: () => run(k.id),
  }));

type Run = (job: Promise<unknown>) => Promise<boolean>;
const Time = ({ at, onSeek }: { at: number; onSeek: (t: number) => void }) => (
  <button
    type="button"
    className="time"
    onClick={() => onSeek(at)}
    aria-label={T(`Play from ${clock(at)}`, `${clock(at)} から再生`)}
  >
    {clock(at)}
  </button>
);

export function BookmarksPanel({
  m,
  kinds,
  edits,
  focus,
  onSeek,
  run,
}: {
  m: Meeting;
  kinds: Kinds;
  edits: boolean;
  /** The bookmark whose note is about to be written. */ focus: string | null;
  onSeek: (t: number) => void;
  run: Run;
}) {
  const [tab, setTab] = useState<"bookmarks" | "highlights">("bookmarks"),
    [only, setOnly] = useState<string | null>(null),
    { bookmarks, highlights } = m.notes,
    used = kinds.all.filter((k) => bookmarks.some((b) => b.kind === k.id)),
    filter = used.some((k) => k.id === only) ? only : null;
  return (
    <div className="notes">
      <div className="segmented" role="group" aria-label={T("Show", "表示")}>
        <button type="button" aria-pressed={tab === "bookmarks"} onClick={() => setTab("bookmarks")}>
          {T("Bookmarks", "ブックマーク")} {bookmarks.length || ""}
        </button>
        <button type="button" aria-pressed={tab === "highlights"} onClick={() => setTab("highlights")}>
          {T("Highlights", "ハイライト")} {highlights.length || ""}
        </button>
      </div>
      {tab === "bookmarks" ? (
        <>
          {used.length > 1 && (
            <div className="chips small">
              <button
                type="button"
                className={`chip ${filter ? "" : "on"}`}
                aria-pressed={!filter}
                onClick={() => setOnly(null)}
              >
                {T("All", "すべて")}
              </button>
              {used.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  className={`chip ${filter === k.id ? "on" : ""}`}
                  aria-pressed={filter === k.id}
                  onClick={() => setOnly(k.id)}
                >
                  <Flag color={k.color} size={12} />
                  {k.name}
                </button>
              ))}
            </div>
          )}
          {!bookmarks.length && (
            <Nothing title={T("No bookmarks yet", "ブックマークはまだありません")}>
              {edits
                ? T(
                    "Press the bookmark button in the player to mark a moment.",
                    "プレーヤーのブックマークボタンで、場面に印を付けられます。",
                  )
                : undefined}
            </Nothing>
          )}
          <ul>
            {bookmarks
              .filter((b) => !filter || b.kind === filter)
              .map((b) => (
                <BookmarkItem key={b.id} {...{ b, m, kinds, edits, onSeek, run }} fresh={b.id === focus} />
              ))}
          </ul>
        </>
      ) : (
        <>
          {!highlights.length && (
            <Nothing title={T("No highlights yet", "ハイライトはまだありません")}>
              {edits
                ? T(
                    "Select words in the transcript to highlight them.",
                    "文字起こしの文章を選択すると、ハイライトできます。",
                  )
                : undefined}
            </Nothing>
          )}
          <ul>
            {highlights.map((h) => (
              <HighlightItem key={h.id} {...{ h, m, edits, onSeek, run }} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
const Nothing = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="nothing">
    <b>{title}</b>
    {children && <p className="hint">{children}</p>}
  </div>
);

function BookmarkItem({
  b,
  m,
  kinds,
  edits,
  fresh,
  onSeek,
  run,
}: {
  b: Bookmark;
  m: Meeting;
  kinds: Kinds;
  edits: boolean;
  fresh: boolean;
  onSeek: (t: number) => void;
  run: Run;
}) {
  const k = kinds.of(b.kind),
    line = lineAt(m.segments, b.at),
    [note, setNote] = useState<string | null>(null),
    box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (fresh) {
      box.current?.focus();
      box.current?.scrollIntoView({ block: "nearest" });
    }
  }, [fresh]);
  const store = async () => {
    if (note !== null && note.trim() !== b.note)
      await run(notesApi.changeBookmark(m.id, b.id, { note: note.trim() }));
    setNote(null);
  };
  return (
    <li className="note">
      <p className="note-head">
        <Flag color={k.color} />
        <b>{k.name}</b>
        <Time at={b.at} onSeek={onSeek} />
        <span className="grow" />
        {edits && (
          <Menu
            label={T("Bookmark", "ブックマーク")}
            items={[
              ...kindItems(kinds, (kind) => void run(notesApi.changeBookmark(m.id, b.id, { kind })), b.kind),
              null,
              {
                label: T("Delete", "削除"),
                icon: "trash",
                danger: true,
                run: () => void run(notesApi.removeBookmark(m.id, b.id)),
              },
            ]}
          >
            <IconButton icon="more" size={14} label={T("More", "その他")} />
          </Menu>
        )}
      </p>
      {line && (
        <button type="button" className="excerpt" onClick={() => onSeek(b.at)}>
          {line.text}
        </button>
      )}
      {edits ? (
        <textarea
          ref={box}
          rows={1}
          maxLength={1000}
          aria-label={T("Note", "メモ")}
          placeholder={T("Add a note", "メモを追加")}
          value={note ?? b.note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => void store()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.blur();
            }
            if (e.key === "Escape") {
              e.stopPropagation();
              setNote(null);
            }
          }}
        />
      ) : (
        b.note && <p>{b.note}</p>
      )}
    </li>
  );
}
function HighlightItem({
  h,
  m,
  edits,
  onSeek,
  run,
}: {
  h: Highlight;
  m: Meeting;
  edits: boolean;
  onSeek: (t: number) => void;
  run: Run;
}) {
  const line = lineOf(m.segments, h.idx);
  return (
    <li className="note">
      <p className="note-head">
        <b>{line && speakerName(m.speakers, line.speaker, words())}</b>
        <Time at={line?.start ?? h.at} onSeek={onSeek} />
        <span className="grow" />
        {edits && (
          <Menu
            label={T("Highlight", "ハイライト")}
            items={[
              {
                node: (
                  <div className="swatch-row">
                    <Swatches
                      value={h.color}
                      onPick={(color) => void run(notesApi.changeHighlight(m.id, h.id, color))}
                    />
                  </div>
                ),
              },
              null,
              {
                label: T("Remove highlight", "ハイライトを解除"),
                icon: "trash",
                danger: true,
                run: () => void run(notesApi.removeHighlight(m.id, h.id)),
              },
            ]}
          >
            <IconButton icon="more" size={14} label={T("More", "その他")} />
          </Menu>
        )}
      </p>
      <button
        type="button"
        className={`excerpt quoted c-${h.color}`}
        onClick={() => onSeek(line?.start ?? h.at)}
      >
        {h.quote}
      </button>
    </li>
  );
}

/* ---------- comments ---------- */
/** What a new comment is about. null: the whole record. */
export type Target = { at: number; quote: string } | null;
function Write({
  value = "",
  label,
  action,
  autoFocus,
  onSend,
  onCancel,
}: {
  value?: string;
  label: string;
  action: string;
  autoFocus?: boolean;
  onSend: (t: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [text, setText] = useState(value),
    [busy, setBusy] = useState(false);
  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await onSend(text.trim())) setText("");
    setBusy(false);
  };
  return (
    <form className="write" onSubmit={send}>
      <textarea
        rows={1}
        autoFocus={autoFocus}
        maxLength={5000}
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send();
          }
          if (e.key === "Escape" && onCancel) {
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      {(text || onCancel) && (
        <div>
          {onCancel && (
            <button type="button" className="button small" onClick={onCancel}>
              {T("Cancel", "キャンセル")}
            </button>
          )}
          <button className="button primary small" disabled={!text.trim() || busy}>
            {action}
          </button>
        </div>
      )}
    </form>
  );
}
export function CommentsPanel({
  m,
  target,
  onTarget,
  onSeek,
  run,
}: {
  m: Meeting;
  target: Target;
  onTarget: (t: Target) => void;
  onSeek: (t: number) => void;
  run: Run;
}) {
  const roots = m.notes.comments
      .filter((c) => !c.parentId)
      .sort((a, b) => (a.at ?? -1) - (b.at ?? -1) || a.createdAt - b.createdAt),
    list = useRef<HTMLDivElement>(null);
  return (
    <div className="comments">
      <div className="notes" ref={list}>
        {!roots.length && (
          <Nothing title={T("No comments yet", "コメントはまだありません")}>
            {T(
              "Select words in the transcript, or point at a line, to comment on it.",
              "文字起こしの文章を選択するか、行にカーソルを合わせるとコメントできます。",
            )}
          </Nothing>
        )}
        <ul>
          {roots.map((c) => (
            <Thread
              key={c.id}
              c={c}
              replies={m.notes.comments.filter((x) => x.parentId === c.id)}
              m={m}
              onSeek={onSeek}
              run={run}
            />
          ))}
        </ul>
      </div>
      <footer>
        {target && (
          <p className="about-line">
            <Time at={target.at} onSeek={onSeek} />
            <span>{target.quote}</span>
            <IconButton
              icon="x"
              size={14}
              label={T("Comment on the whole record instead", "記録全体へのコメントに切り替える")}
              onClick={() => onTarget(null)}
            />
          </p>
        )}
        <Write
          key={target ? `${target.at} ${target.quote}` : "all"}
          autoFocus={target !== null}
          label={
            target
              ? T("Comment on this part", "この部分にコメント")
              : T("Comment on this record", "この記録にコメント")
          }
          action={T("Comment", "コメント")}
          onSend={async (text) => {
            const ok = await run(notesApi.comment(m.id, { text, ...target }));
            if (ok) {
              onTarget(null);
              if (!target) list.current?.scrollTo({ top: 0 });
            }
            return ok;
          }}
        />
      </footer>
    </div>
  );
}
function Thread({
  c,
  replies,
  m,
  onSeek,
  run,
}: {
  c: Comment;
  replies: Comment[];
  m: Meeting;
  onSeek: (t: number) => void;
  run: Run;
}) {
  const [replying, setReplying] = useState(false);
  return (
    <li className="note thread">
      {c.at !== null && (
        <button type="button" className="excerpt quoted c-blue" onClick={() => onSeek(c.at!)}>
          <span className="time">{clock(c.at)}</span> {c.quote ?? lineAt(m.segments, c.at)?.text}
        </button>
      )}
      {[c, ...replies].map((x) => (
        <Said key={x.id} c={x} m={m} run={run} threads={x === c ? replies.length : 0} />
      ))}
      {replying ? (
        <Write
          autoFocus
          label={T("Reply", "返信")}
          action={T("Reply", "返信")}
          onCancel={() => setReplying(false)}
          onSend={async (text) => {
            const ok = await run(notesApi.comment(m.id, { text, parentId: c.id }));
            if (ok) setReplying(false);
            return ok;
          }}
        />
      ) : (
        <button type="button" className="link reply" onClick={() => setReplying(true)}>
          {T("Reply", "返信")}
        </button>
      )}
    </li>
  );
}
function Said({ c, m, run, threads }: { c: Comment; m: Meeting; run: Run; threads: number }) {
  const { person, session, show } = useApp(),
    [editing, setEditing] = useState(false),
    who = person(c.userId),
    own = session.accounts ? c.userId === session.me!.id : c.userId === null;
  const remove = () => {
    const yes = () => void run(notesApi.removeComment(m.id, c.id));
    if (threads)
      show(
        <Confirm
          title={T("Delete this comment?", "このコメントを削除しますか？")}
          action={T("Delete", "削除")}
          onYes={yes}
        >
          {T("Its replies are deleted too.", "返信も一緒に削除されます。")}
        </Confirm>,
      );
    else yes();
  };
  return (
    <div className="said">
      {session.accounts && <Avatar person={who} size={24} />}
      <div>
        <p className="note-head">
          {session.accounts && <b>{who?.name ?? T("Former member", "以前のメンバー")}</b>}
          <small>
            {when(c.createdAt)}
            {c.edited && ` · ${T("edited", "編集済み")}`}
          </small>
          <span className="grow" />
          {(own || m.level === 2) && (
            <Menu
              label={T("Comment", "コメント")}
              items={[
                own && { label: T("Edit", "編集"), icon: "edit", run: () => setEditing(true) },
                { label: T("Delete", "削除"), icon: "trash", danger: true, run: remove },
              ]}
            >
              <IconButton icon="more" size={14} label={T("More", "その他")} />
            </Menu>
          )}
        </p>
        {editing ? (
          <Write
            autoFocus
            value={c.text}
            label={T("Comment", "コメント")}
            action={T("Save", "保存")}
            onCancel={() => setEditing(false)}
            onSend={async (text) => {
              const ok = await run(notesApi.changeComment(m.id, c.id, text));
              if (ok) setEditing(false);
              return ok;
            }}
          />
        ) : (
          <p className="words">{c.text}</p>
        )}
      </div>
    </div>
  );
}

/* ---------- attachments ---------- */
const PICTURE = /^image\/(png|jpeg|webp|gif)$/;
export function AttachmentsDialog({
  id,
  name,
  edits,
  onChange,
}: {
  id: string;
  name: string;
  edits: boolean;
  onChange: () => void;
}) {
  const { show, person } = useApp(),
    [list, setList] = useState<Attachment[] | null>(null),
    [busy, setBusy] = useState<string | null>(null),
    [problem, setProblem] = useState(""),
    [over, setOver] = useState(false),
    pick = useRef<HTMLInputElement>(null);
  const load = () =>
    meetingsApi.get(id).then(
      (m) => setList(m.notes.attachments),
      (e) => setProblem(message(e)),
    );
  useEffect(() => {
    void load();
  }, []);
  const add = async (files: Iterable<File>) => {
    setProblem("");
    for (const f of files) {
      if (f.size > MAX_ATTACHMENT) {
        setProblem(T(`${f.name} is larger than 50 MB.`, `${f.name} は50 MBを超えています。`));
        continue;
      }
      setBusy(f.name);
      try {
        await notesApi.attach(id, f);
        await load();
      } catch (e) {
        setProblem(message(e));
      }
    }
    setBusy(null);
    onChange();
  };
  const remove = async (a: Attachment) => {
    setProblem("");
    try {
      await notesApi.detach(id, a.id);
      await load();
    } catch (e) {
      setProblem(message(e));
    }
    onChange();
  };
  return (
    <Dialog
      title={T("Attachments", "添付ファイル")}
      onClose={() => show(null)}
      actions={
        <button type="button" className="button primary" onClick={() => show(null)}>
          {T("Done", "完了")}
        </button>
      }
    >
      <div
        className="attachments"
        onDragOver={(e) => {
          if (edits && e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => {
          if (!edits) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          void add([...e.dataTransfer.files]);
        }}
      >
        <p className="hint">
          {T(
            `Files that belong with “${name}”, such as slides or an agenda.`,
            `「${name}」に関連するファイル（資料や議題など）です。`,
          )}
        </p>
        <ul aria-busy={!list}>
          {list?.map((a) => (
            <li key={a.id}>
              {PICTURE.test(a.type) ? (
                <img src={`/api/meetings/${id}/attachments/${a.id}?show`} alt="" loading="lazy" />
              ) : (
                <span className="file-type">
                  <Icon n="template" />
                </span>
              )}
              <span>
                <b>{a.name}</b>
                <small>
                  {[size(a.size), person(a.userId)?.name, when(a.createdAt)].filter(Boolean).join(" · ")}
                </small>
              </span>
              <a
                className="icon-button"
                href={`/api/meetings/${id}/attachments/${a.id}`}
                download={a.name}
                aria-label={T(`Download ${a.name}`, `${a.name} をダウンロード`)}
                title={T("Download", "ダウンロード")}
              >
                <Icon n="download" size={18} />
              </a>
              {edits && (
                <IconButton
                  icon="trash"
                  label={T(`Delete ${a.name}`, `${a.name} を削除`)}
                  onClick={() => void remove(a)}
                />
              )}
            </li>
          ))}
          {list?.length === 0 && !edits && (
            <li className="hint">{T("Nothing is attached.", "添付ファイルはありません。")}</li>
          )}
        </ul>
        {edits && (
          <button
            type="button"
            className={`attach-zone ${over ? "over" : ""}`}
            disabled={busy !== null}
            onClick={() => pick.current?.click()}
          >
            {busy ? (
              <>
                <span className="spin" aria-hidden="true" />
                <span>{T(`Uploading ${busy}…`, `${busy} をアップロードしています…`)}</span>
              </>
            ) : (
              <>
                <Icon n="clip" />
                <span>
                  {T("Drop files here, or choose them", "ファイルをドロップするか、クリックして選択")}
                </span>
                <small>{T("Up to 50 MB each", "1ファイル50 MBまで")}</small>
              </>
            )}
          </button>
        )}
        <input
          ref={pick}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const f = [...(e.target.files ?? [])];
            e.target.value = "";
            void add(f);
          }}
        />
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/* ---------- settings ---------- */
export function BookmarkSettings() {
  const { attempt, show } = useApp(),
    kinds = useKinds();
  const edit = (k?: BookmarkKind) =>
    show(
      <KindDialog
        from={k}
        onSave={(x) =>
          void attempt(
            () => (k ? notesApi.changeKind(k.id, x) : notesApi.makeKind(x)),
            T("Saved.", "保存しました。"),
          )
        }
      />,
    );
  const remove = (k: BookmarkKind) =>
    show(
      <Confirm
        title={T(`Delete “${k.name}”?`, `「${k.name}」を削除しますか？`)}
        action={T("Delete", "削除")}
        onYes={() => void attempt(() => notesApi.removeKind(k.id), T("Deleted.", "削除しました。"))}
      >
        {T(
          "Moments already bookmarked with it stay, as “Key point”.",
          "このブックマークが付いた場面は「重要」に変わります。",
        )}
      </Confirm>,
    );
  return (
    <div className="bookmark-settings">
      <p className="hint">
        {T(
          "Bookmarks mark moments in a recording. Everyone in the workspace uses the same set.",
          "ブックマークは録音の場面に印を付けるものです。ワークスペースの全員が同じ種類を使います。",
        )}
      </p>
      <h2>{T("Default bookmarks", "標準のブックマーク")}</h2>
      <ul>
        {builtIn().map((k) => (
          <li key={k.id}>
            <Flag color={k.color} size={18} />
            <b>{k.name}</b>
          </li>
        ))}
      </ul>
      <h2>
        <span>
          {T("Custom bookmarks", "カスタムブックマーク")}{" "}
          <small>
            {kinds.custom.length}/{MAX_KINDS}
          </small>
        </span>
        <button
          type="button"
          className="button"
          disabled={kinds.custom.length >= MAX_KINDS}
          onClick={() => edit()}
        >
          <Icon n="plus" size={14} />
          {T("Add", "追加")}
        </button>
      </h2>
      {kinds.problem && (
        <p role="alert" className="problem">
          {kinds.problem}
        </p>
      )}
      <ul>
        {kinds.custom.map((k) => (
          <li key={k.id}>
            <Flag color={k.color} size={18} />
            <b>{k.name}</b>
            <IconButton
              icon="edit"
              label={T(`Edit ${k.name}`, `「${k.name}」を編集`)}
              onClick={() => edit(k)}
            />
            <IconButton
              icon="trash"
              label={T(`Delete ${k.name}`, `「${k.name}」を削除`)}
              onClick={() => remove(k)}
            />
          </li>
        ))}
        {!kinds.custom.length && (
          <li className="hint">
            {T(
              "Add your own, such as “Question” or “Quote”.",
              "「質問」や「引用」など、独自の種類を追加できます。",
            )}
          </li>
        )}
      </ul>
    </div>
  );
}
function KindDialog({
  from,
  onSave,
}: {
  from?: BookmarkKind;
  onSave: (k: Omit<BookmarkKind, "id">) => void;
}) {
  const { show } = useApp(),
    [name, setName] = useState(from?.name ?? ""),
    [color, setColor] = useState<Color>(from?.color ?? "green");
  return (
    <Dialog
      title={from ? T("Edit bookmark", "ブックマークを編集") : T("Add bookmark", "ブックマークを追加")}
      onClose={() => show(null)}
      onSubmit={() => {
        if (name.trim()) {
          show(null);
          onSave({ name: name.trim(), color });
        }
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!name.trim()}>
            {T("Save", "保存")}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{T("Name", "名前")}</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="field">
        <span>{T("Color", "色")}</span>
        <Swatches value={color} onPick={setColor} />
      </div>
    </Dialog>
  );
}
export const manageKinds = (): MenuItem => ({
  label: T("Manage bookmarks", "ブックマークを管理"),
  icon: "gear",
  run: () => go("/settings/bookmarks"),
});
