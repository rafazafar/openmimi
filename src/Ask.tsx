import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  type AskEvent,
  type ChatItem,
  type ChatMessage,
  MAX_QUESTION,
  seconds,
  type Source,
} from "../shared/ask";
import type { Meeting } from "../shared/meetings";
import { askApi } from "./api/ask";
import { Confirm } from "./Confirm";
import { message, said, T, when } from "./prefs";
import { useApp } from "./store";
import { go, Icon, IconButton, Link, Select } from "./ui";

/* ---------- formatted answers ---------- */
type Cite = (n: number, clock: string, key: number) => ReactNode;
const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[(\d+)@((?:\d+:)?\d+:\d\d)\]/g;
function inline(text: string, cite: Cite): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    out.push(
      m[1] !== undefined ? (
        <b key={at}>{inline(m[1], cite)}</b>
      ) : m[2] !== undefined ? (
        <code key={at}>{m[2]}</code>
      ) : (
        cite(Number(m[3]), m[4]!, at)
      ),
    );
  }
  // The start of a place or of bold text is held back until the rest of it arrives.
  out.push(text.slice(at).replace(/\[\d*@?[\d:]*$|\*\*$/, ""));
  return out;
}
/** Shows the little Markdown the AI is asked to use. Everything else stays as plain text. */
function Rich({ text, cite }: { text: string; cite: Cite }) {
  type Part =
    | { tag: "p" | "h"; text: string }
    | { tag: "ul" | "ol"; items: { text: string; deep: boolean }[]; start: number };
  const parts: Part[] = [];
  let open = false;
  for (const line of text.split("\n")) {
    const heading = /^#{1,6}\s+(.*)/.exec(line),
      item = /^(\s*)(?:[-*•]|(\d+)[.)])\s+(.*)/.exec(line),
      last = parts.at(-1);
    if (heading) {
      parts.push({ tag: "h", text: heading[1]! });
      open = false;
    } else if (item) {
      const deep = item[1]!.length > 1,
        tag = item[2] ? "ol" : "ul",
        entry = { text: item[3]!, deep };
      if (last && "items" in last && (deep || last.tag === tag)) last.items.push(entry);
      else parts.push({ tag, items: [entry], start: Number(item[2] ?? 1) });
      open = false;
    } else if (!line.trim()) open = false;
    else if (open && last && "text" in last) last.text += `\n${line}`;
    else {
      parts.push({ tag: "p", text: line });
      open = true;
    }
  }
  return (
    <div className="rich">
      {parts.map((p, i) =>
        "items" in p ? (
          (() => {
            const items = p.items.map((x, j) => (
              <li key={j} className={x.deep ? "deep" : ""}>
                {inline(x.text, cite)}
              </li>
            ));
            return p.tag === "ol" ? (
              <ol key={i} start={p.start}>
                {items}
              </ol>
            ) : (
              <ul key={i}>{items}</ul>
            );
          })()
        ) : p.tag === "h" ? (
          <h4 key={i}>{inline(p.text, cite)}</h4>
        ) : (
          <p key={i}>{inline(p.text, cite)}</p>
        ),
      )}
    </div>
  );
}
const plain = (t: string) => t.replace(/\s*\[\d+@[\d:]+\]/g, "").replace(/\*\*(.+?)\*\*/g, "$1");

/* ---------- one conversation ---------- */
type About = { meeting: Meeting; onSeek: (t: number) => void } | null;
const starters = (about: About): string[] =>
  about
    ? [
        T("What are the key points?", "要点を教えてください"),
        T("List who has to do what, and by when", "誰が何をいつまでに行うか一覧にして"),
        T("Write a follow-up email", "お礼と確認のメールを書いて"),
        T("What was left undecided?", "まだ決まっていないことは？"),
      ]
    : [
        T("What was decided in my latest meetings?", "最近の会議で決まったことは？"),
        T("Which tasks are still open?", "まだ終わっていないタスクは？"),
        T("Summarize this week’s meetings", "今週の会議を要約して"),
        T("Prepare me for the next meeting", "次の会議の準備を手伝って"),
      ];
type Live = { state: "thinking" | "writing"; note?: string; text: string };

/** `id` is null for a chat that has not started. */
export function Conversation({
  id,
  about,
  project = null,
  onStarted,
}: {
  id: string | null;
  about: About;
  /** Where a new chat starts out looking. */ project?: string | null;
  onStarted: (id: string) => void;
}) {
  const { say, session, folders } = useApp(),
    [scope, setScope] = useState(project),
    [messages, setMessages] = useState<ChatMessage[] | null>(id ? null : []),
    [live, setLive] = useState<Live | null>(null),
    [problem, setProblem] = useState<{ text: string; question?: string } | null>(null),
    [draft, setDraft] = useState("");
  const shown = useRef(id),
    stop = useRef<AbortController | null>(null),
    end = useRef<HTMLDivElement>(null),
    stuck = useRef(true);
  const load = useCallback((x: string) => {
    setProblem(null);
    askApi.chat(x).then(
      (c) => {
        if (shown.current === x) {
          setMessages(c.messages);
          setScope(c.folderId);
        }
      },
      (e) => {
        if (shown.current === x) setProblem({ text: message(e) });
      },
    );
  }, []);
  useEffect(() => {
    // A chat that just got its id is already on screen.
    if (id === shown.current && messages) return;
    shown.current = id;
    stop.current?.abort();
    setLive(null);
    setProblem(null);
    setMessages(id ? null : []);
    if (id) load(id);
  }, [id]);
  useEffect(() => {
    if (!id) setScope(project);
  }, [id, project]);
  useEffect(() => {
    if (id) load(id);
    return () => stop.current?.abort();
  }, []);
  useEffect(() => {
    if (stuck.current) end.current?.scrollIntoView({ block: "end" });
  }, [messages, live]);

  const ask = async (question: string) => {
    if (live || !messages || !question.trim()) return;
    const mine = new AbortController();
    stop.current = mine;
    stuck.current = true;
    setDraft("");
    setProblem(null);
    setMessages((m) => [...m!, { role: "user", content: question.trim(), sources: [] }]);
    setLive({
      state: "thinking",
      note: about ? undefined : T("Searching your records…", "記録を検索しています…"),
      text: "",
    });
    let text = "",
      sources: Source[] = [],
      failed: string | null = null;
    try {
      await askApi.ask(
        {
          question: question.trim(),
          chat: shown.current ?? undefined,
          meeting: about?.meeting.id,
          folder: shown.current ? undefined : (scope ?? undefined),
          today: new Date().toLocaleDateString("sv"),
        },
        (e: AskEvent) => {
          if (mine.signal.aborted) return;
          if (e.type === "chat" && shown.current !== e.id) {
            shown.current = e.id;
            onStarted(e.id);
          }
          if (e.type === "reading")
            setLive({
              state: "thinking",
              note: T(
                `Reading ${e.records} ${e.records === 1 ? "record" : "records"}…`,
                `${e.records}件の記録を確認しています…`,
              ),
              text,
            });
          if (e.type === "text") {
            text += e.text;
            setLive({ state: "writing", text });
          }
          if (e.type === "done") sources = e.sources;
          if (e.type === "error") failed = said(e.error);
        },
        mine.signal,
      );
    } catch (e) {
      if (!mine.signal.aborted) failed = message(e);
    }
    if (stop.current !== mine) return;
    stop.current = null;
    setLive(null);
    if (text) setMessages((m) => [...(m ?? []), { role: "assistant", content: text, sources }]);
    if (failed) setProblem({ text: failed, question });
  };
  const cite =
    (sources: Source[]): Cite =>
    (n, clock, key) => {
      const t = seconds(clock);
      if (about)
        return (
          <button
            key={key}
            type="button"
            className="cite"
            onClick={() => about.onSeek(t)}
            aria-label={T(`Play from ${clock}`, `${clock} から再生`)}
          >
            {clock}
          </button>
        );
      const s = sources.find((x) => x.n === n);
      return s ? (
        <Link key={key} className="cite" to={`/m/${s.id}#t=${t}`} title={`${s.name} ${clock}`}>
          {clock}
        </Link>
      ) : null;
    };
  const copy = (t: string) =>
    void navigator.clipboard.writeText(plain(t)).then(
      () => say(T("Copied.", "コピーしました。")),
      () => say(T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"), true),
    );
  const empty = messages?.length === 0 && !live,
    projects = (folders ?? []).filter((f) => f.root),
    all = T("All projects", "すべてのプロジェクト");
  const scopeName = scope
    ? (folders?.find((f) => f.id === scope)?.name ??
      T("a project that is gone or closed to you", "削除済みまたはアクセスできないプロジェクト"))
    : all;
  const why = !(session.aiFeatures?.ask ?? session.summaries)
    ? T("An admin can set up Ask AI in AI settings.", "管理者が AI 設定で Ask AI を設定できます。")
    : about && !about.meeting.segments.length
      ? T("You can ask once the transcript is ready.", "文字起こしが完了すると質問できます。")
      : null;
  return (
    <div className="chat">
      <div
        className="chat-log"
        role="log"
        aria-busy={Boolean(live)}
        onScroll={(e) => {
          const b = e.currentTarget;
          stuck.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60;
        }}
      >
        {!messages && !problem && (
          <div className="skeleton lines" role="status" aria-label={T("Loading", "読み込み中")}>
            <i />
            <i />
            <i />
          </div>
        )}
        {empty && (
          <div className="chat-start">
            <h3>
              {about
                ? T("What do you want to know about this meeting?", "この会議について何を知りたいですか？")
                : scope
                  ? T(
                      `What do you want to know about ${scopeName}?`,
                      `「${scopeName}」について何を知りたいですか？`,
                    )
                  : T("What do you want to know about your meetings?", "会議について何を知りたいですか？")}
            </h3>
            {why ? (
              <p className="hint">{why}</p>
            ) : (
              starters(about).map((s) => (
                <button key={s} type="button" className="starter" onClick={() => void ask(s)}>
                  <Icon n="spark" size={14} />
                  <span>{s}</span>
                </button>
              ))
            )}
          </div>
        )}
        {messages?.map((m, i) =>
          m.role === "user" ? (
            <p key={i} className="asked">
              {m.content}
            </p>
          ) : (
            <div key={i} className="answer">
              <Rich text={m.content} cite={cite(m.sources)} />
              {!about && m.sources.length > 0 && (
                <ul className="sources" aria-label={T("Sources", "参照した記録")}>
                  {m.sources.map((s) => (
                    <li key={s.n}>
                      <Link to={`/m/${s.id}`}>
                        <Icon n="wave" size={12} />
                        <span>{s.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <IconButton
                icon="copy"
                size={16}
                label={T("Copy answer", "回答をコピー")}
                onClick={() => copy(m.content)}
              />
            </div>
          ),
        )}
        {live && (
          <div className="answer live">
            {live.text ? (
              <Rich text={live.text} cite={cite([])} />
            ) : (
              <p className="hint" role="status">
                <span className="spin" aria-hidden="true" />
                {live.note ?? T("Thinking…", "考えています…")}
              </p>
            )}
          </div>
        )}
        {problem && (
          <div className="notice bad" role="alert">
            <Icon n="alert" />
            <p>{problem.text}</p>
            {problem.question && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  setMessages((m) => (m?.at(-1)?.role === "user" ? m.slice(0, -1) : m));
                  void ask(problem.question!);
                }}
              >
                {T("Try again", "再試行")}
              </button>
            )}
          </div>
        )}
        <div ref={end} />
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(draft);
        }}
      >
        <textarea
          rows={1}
          maxLength={MAX_QUESTION}
          disabled={why !== null}
          value={draft}
          aria-label={T("Your question", "質問")}
          placeholder={
            about
              ? T("Ask about this meeting", "この会議について質問")
              : scope
                ? T(`Ask about ${scopeName}`, `「${scopeName}」について質問`)
                : T("Ask about all your records", "すべての記録について質問")
          }
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void ask(draft);
            }
          }}
        />
        <div>
          {!about && empty && projects.length > 0 ? (
            <Select
              aria-label={T("Where to look", "検索範囲")}
              value={scope ?? ""}
              options={[
                ["", all],
                ...projects.map((f) => [f.id, f.name] as const),
                ...(scope && !projects.some((f) => f.id === scope) ? [[scope, scopeName] as const] : []),
              ]}
              onChange={(x) => go(x ? `/ask/project/${x}` : "/ask", true)}
            />
          ) : (
            <span className="scope">
              <Icon n={about ? "wave" : scope ? "project" : "folder"} size={12} />
              <span>{about ? about.meeting.name : scopeName}</span>
            </span>
          )}
          {(session.aiFeatures?.ask ?? session.summaries) && session.model && (
            <span className="model" title={session.model}>
              {session.model}
            </span>
          )}
          {live ? (
            <IconButton
              icon="stop"
              size={14}
              className="send"
              label={T("Stop", "停止")}
              onClick={() => {
                const m = stop.current,
                  text = live.text;
                stop.current = null;
                m?.abort();
                setLive(null);
                if (text) setMessages((x) => [...x!, { role: "assistant", content: text, sources: [] }]);
              }}
            />
          ) : (
            <button
              className="icon-button send"
              aria-label={T("Send", "送信")}
              title={T("Send", "送信")}
              disabled={!draft.trim() || why !== null}
            >
              <Icon n="arrowUp" size={16} />
            </button>
          )}
        </div>
      </form>
      <p className="fine">
        {T(
          "AI can make mistakes. Check the linked parts of the recording.",
          "AIの回答は誤っている場合があります。リンク先の録音で確認してください。",
        )}
      </p>
    </div>
  );
}

/** Earlier chats, newest first. */
export function History({
  meeting,
  now,
  onOpen,
  onGone,
  version,
}: {
  meeting: string | null;
  now: string | null;
  onOpen: (id: string) => void;
  onGone: (id: string) => void;
  version: number;
}) {
  const { attempt, show, folders } = useApp(),
    [list, setList] = useState<ChatItem[] | null>(null),
    [problem, setProblem] = useState("");
  const load = useCallback(
    () =>
      askApi.chats(meeting).then(
        (l) => {
          setList(l);
          setProblem("");
        },
        (e) => setProblem(message(e)),
      ),
    [meeting],
  );
  useEffect(() => {
    void load();
  }, [load, version]);
  const remove = (c: ChatItem) =>
    show(
      <Confirm
        title={T("Delete this chat?", "このチャットを削除しますか？")}
        action={T("Delete", "削除")}
        onYes={() =>
          void attempt(() => askApi.removeChat(c.id)).then((ok) => {
            if (ok) {
              onGone(c.id);
              void load();
            }
          })
        }
      >
        {c.title}
      </Confirm>,
    );
  return (
    <div className="history">
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {list?.length === 0 && (
        <p className="hint">
          {T(
            "Your chats appear here. Only you can see them.",
            "チャットはここに表示されます。自分だけが見ることができます。",
          )}
        </p>
      )}
      <ul>
        {list?.map((c) => (
          <li key={c.id} className={c.id === now ? "on" : ""}>
            <button type="button" aria-current={c.id === now || undefined} onClick={() => onOpen(c.id)}>
              <span>{c.title}</span>
              <small>
                {[when(c.updatedAt), folders?.find((f) => f.id === c.folderId)?.name]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </button>
            <IconButton
              icon="trash"
              size={14}
              label={T(`Delete ${c.title}`, `「${c.title}」を削除`)}
              onClick={() => remove(c)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Asks about every record this person can open, or those of one project. */
export function AskPage({ id, project }: { id: string | null; project: string | null }) {
  const [listed, setListed] = useState(0),
    [open, setOpen] = useState(false),
    to = (x: string | null) => {
      setOpen(false);
      go(x ? `/ask/${x}` : "/ask");
    };
  useEffect(() => {
    document.title = `${T("Ask AI", "AIに質問")} · OpenMimi`;
  });
  return (
    <div className="card ask-page">
      <aside className={open ? "open" : ""}>
        <button type="button" className="button" onClick={() => to(null)}>
          <Icon n="plus" size={14} />
          {T("New chat", "新しいチャット")}
        </button>
        <History
          meeting={null}
          now={id}
          version={listed}
          onOpen={to}
          onGone={(x) => {
            if (x === id) to(null);
          }}
        />
      </aside>
      <section aria-label={T("Ask AI", "AIに質問")}>
        <header>
          <h1>{T("Ask AI", "AIに質問")}</h1>
          <span className="phone-only">
            <IconButton
              icon="clock"
              label={T("Chat history", "チャット履歴")}
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            />
          </span>
        </header>
        <Conversation
          id={id}
          about={null}
          project={project}
          onStarted={(x) => {
            go(`/ask/${x}`, true);
            setListed((n) => n + 1);
          }}
        />
      </section>
    </div>
  );
}

/** Asks about one meeting, next to its transcript. */
export function AskPanel({
  m,
  onSeek,
  tools,
}: {
  m: Meeting;
  onSeek: (t: number) => void;
  tools: (buttons: ReactNode) => ReactNode;
}) {
  const [id, setId] = useState<string | null>(null),
    [past, setPast] = useState(false),
    [round, setRound] = useState(0);
  return (
    <>
      {tools(
        <>
          <IconButton
            icon="edit"
            label={T("New chat", "新しいチャット")}
            onClick={() => {
              setId(null);
              setPast(false);
              setRound(round + 1);
            }}
          />
          <IconButton
            icon="clock"
            label={T("Chat history", "チャット履歴")}
            aria-pressed={past}
            onClick={() => setPast(!past)}
          />
        </>,
      )}
      {past ? (
        <History
          meeting={m.id}
          now={id}
          version={0}
          onOpen={(x) => {
            setId(x);
            setPast(false);
            setRound(round + 1);
          }}
          onGone={(x) => {
            if (x === id) setId(null);
          }}
        />
      ) : (
        <Conversation key={round} id={id} about={{ meeting: m, onSeek }} onStarted={setId} />
      )}
    </>
  );
}
