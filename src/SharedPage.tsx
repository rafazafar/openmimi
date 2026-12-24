import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lineOf } from "../shared/notes";
import { summaryText } from "../shared/minutes";
import { speakerName } from "../shared/transcript";
import type { SharedRecord } from "../shared/sharing";
import type { Media } from "./embed";
import { useWide } from "./Meeting";
import { MindMap } from "./MindMap";
import { Reader } from "./minutes";
import { Player } from "./Player";
import { length, said, T, usePrefs, when, words } from "./prefs";
import { Logo } from "./Shell";
import { Empty, Face, IconButton, Tabs } from "./ui";

type Shared = Extract<SharedRecord, { locked: false }>;
type State =
  | { is: "loading" }
  | { is: "locked" }
  | { is: "open"; r: Shared }
  | { is: "gone"; why: string; lost: boolean };
/** Bookmarks stay inside the workspace, but the player asks for their kinds. */
const NO_KINDS = { all: [], of: () => ({ id: "", name: "", color: "blue" as const }) };
/** Two digits each, so the times line up. */
const stamp = (seconds: number) => {
  const s = Math.floor(seconds),
    h = Math.floor(s / 3600),
    two = (n: number) => String(n).padStart(2, "0");
  return `${h ? `${two(h)}:` : ""}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};

/** What a public link opens: one record to read and play, without signing in. */
export function SharedPage({ token }: { token: string }) {
  usePrefs();
  const [state, setState] = useState<State>({ is: "loading" });
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/p/${token}/data`),
        body = (await res.json()) as SharedRecord & { error?: string };
      if (!res.ok) return setState({ is: "gone", why: said(body.error ?? ""), lost: false });
      setState(body.locked ? { is: "locked" } : { is: "open", r: body });
      if (!body.locked) document.title = body.name;
    } catch {
      setState({ is: "gone", why: "", lost: true });
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);
  if (state.is === "loading")
    return (
      <main className="gate" role="status" aria-label={T("Loading", "読み込み中")}>
        <span className="spin" />
      </main>
    );
  if (state.is === "locked") return <Locked token={token} onOpen={() => void load()} />;
  if (state.is === "gone")
    return (
      <main className="gate">
        <Logo />
        {state.lost ? (
          <>
            <p role="alert">
              {T(
                "The page could not be loaded. Check your connection.",
                "ページを読み込めませんでした。接続を確認してください。",
              )}
            </p>
            <button type="button" className="button" onClick={() => void load()}>
              {T("Try again", "再試行")}
            </button>
          </>
        ) : (
          <>
            <p role="alert">{state.why}</p>
            <p className="hint">
              {T(
                "It may have expired or been turned off. Ask the person who sent it for a new one.",
                "期限切れか、無効になっている可能性があります。送信者に新しいリンクを依頼してください。",
              )}
            </p>
          </>
        )}
      </main>
    );
  return <Opened r={state.r} token={token} />;
}

function Locked({ token, onOpen }: { token: string; onOpen: () => void }) {
  const [problem, setProblem] = useState(""),
    [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setProblem("");
    const res = await fetch(`/p/${token}/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-requested-with": "XMLHttpRequest" },
      body: JSON.stringify({ password: new FormData(e.currentTarget).get("password") }),
    }).catch(() => null);
    if (res?.ok) return onOpen();
    setProblem(
      said(
        ((await res?.json().catch(() => null)) as { error?: string } | null)?.error ??
          "Could not reach the server. Check your connection.",
      ),
    );
    setBusy(false);
  };
  return (
    <main className="gate">
      <Logo />
      <form onSubmit={(e) => void submit(e)}>
        <label htmlFor="password">
          {T("Enter the password to view this record", "この記録を見るにはパスワードを入力してください")}
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="off"
          required
          autoFocus
          maxLength={100}
        />
        <button className="button primary" disabled={busy}>
          {T("View", "表示")}
        </button>
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
      </form>
    </main>
  );
}

function Opened({ r, token }: { r: Shared; token: string }) {
  const audio = useRef<Media>(null),
    list = useRef<HTMLOListElement>(null),
    scrolled = useRef(0),
    [time, setTime] = useState(0),
    [stage, setStage] = useState<HTMLElement | null>(null),
    [flat, setFlat] = useState(false),
    [folded, setFolded] = useState(false),
    [view, setView] = useState<"summary" | "map">("summary"),
    [tab, setTab] = useState<"notes" | "transcript">(r.notes ? "notes" : "transcript"),
    [copied, setCopied] = useState(false);
  const wide = useWide(),
    plays = r.stored || r.embed !== null,
    picture = !flat && (r.embed !== null || (r.stored && r.contentType.startsWith("video/"))),
    both = r.notes && r.transcript,
    notes = r.notes && (wide ? !(folded && both) : tab === "notes"),
    script = r.transcript && (wide || tab === "transcript");
  const speakers = useMemo(
      () =>
        [...new Set(r.segments.map((s) => s.speaker))].sort((a, b) =>
          a.localeCompare(b, "en", { numeric: true }),
        ),
      [r],
    ),
    now = r.timed === false ? -1 : r.segments.findLastIndex((s) => s.start <= time + 0.05);
  const seek = useCallback((t: number) => {
    setTime(t);
    const a = audio.current;
    if (a) {
      a.currentTime = t;
      void a.play().catch(() => undefined);
    }
  }, []);
  useEffect(() => {
    const touched = () => {
      scrolled.current = Date.now();
    };
    addEventListener("wheel", touched, { passive: true });
    addEventListener("touchmove", touched, { passive: true });
    return () => {
      removeEventListener("wheel", touched);
      removeEventListener("touchmove", touched);
    };
  }, []);
  // Follows the recording, unless someone is reading elsewhere.
  useEffect(() => {
    if (audio.current?.paused === false && Date.now() - scrolled.current > 5000)
      list.current?.children[now]?.scrollIntoView({
        block: "center",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
  }, [now]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  const visit = (idx: number) => {
    const x = lineOf(r.segments, idx);
    if (!x || !plays || r.timed === false) return;
    seek(x.start);
    if (!wide && both) setTab("transcript");
  };
  // On a phone the video waits behind the minutes, so that it keeps playing.
  const s = r.summary,
    film = picture && (
      <div className="stage">
        <div ref={setStage} />
      </div>
    );
  return (
    <div className={`shared ${notes && (script || picture) ? "" : "single"} ${plays ? "plays" : ""}`}>
      <header>
        <Logo />
        <div>
          <small>
            {T(`${r.by} shared a record with you on OpenMimi.`, `${r.by} が OpenMimi で記録を共有しました。`)}
          </small>
          <h1>{r.name}</h1>
        </div>
        <p className="meta wide-only">
          <span>{when(r.createdAt)}</span>
          {r.duration !== null && <span>{length(r.duration)}</span>}
        </p>
      </header>
      {!wide && both && (
        <Tabs
          value={tab}
          onChange={setTab}
          label={T("View", "表示")}
          options={[
            ["notes", T("Minutes", "議事録")],
            ["transcript", T("Transcript", "文字起こし")],
          ]}
        />
      )}
      <div className="shared-desk">
        {notes && (
          <section className="minutes" aria-label={T("Minutes", "議事録")}>
            <div className="minutes-bar">
              <div className="segmented" role="group" aria-label={T("View", "表示")}>
                <button type="button" aria-pressed={view === "summary"} onClick={() => setView("summary")}>
                  {T("Summary", "要約")}
                </button>
                <button
                  type="button"
                  aria-pressed={view === "map"}
                  disabled={!s}
                  onClick={() => setView("map")}
                >
                  {T("Mind map", "マインドマップ")}
                </button>
              </div>
              <span className="grow" />
              {s && (
                <IconButton
                  icon={copied ? "check" : "copy"}
                  label={copied ? T("Copied.", "コピーしました。") : T("Copy minutes", "議事録をコピー")}
                  onClick={() =>
                    void navigator.clipboard.writeText(`# ${s.title}\n\n${summaryText(s)}`).then(
                      () => setCopied(true),
                      () => undefined,
                    )
                  }
                />
              )}
              {wide && both && (
                <IconButton
                  icon="fold"
                  label={T("Hide minutes", "議事録を隠す")}
                  onClick={() => setFolded(true)}
                />
              )}
            </div>
            {!s ? (
              <Empty art="list" title={T("No minutes", "議事録はありません")} />
            ) : view === "map" ? (
              <MindMap summary={s} name={r.name} onPick={visit} />
            ) : (
              <div className="minutes-body">
                <Reader
                  s={s}
                  m={r}
                  onSeek={(t) => {
                    seek(t);
                    if (!wide && both) setTab("transcript");
                  }}
                />
              </div>
            )}
          </section>
        )}
        {(script || film) && (
          <section
            className={`shared-script ${script ? "" : "film"} ${!script && both ? "behind" : ""}`}
            aria-label={script ? T("Transcript", "文字起こし") : T("Video", "動画")}
          >
            {script && wide && (
              <h2>
                {folded && both && (
                  <IconButton
                    icon="unfold"
                    label={T("Show minutes", "議事録を表示")}
                    onClick={() => setFolded(false)}
                  />
                )}
                {T("Transcript", "文字起こし")}
              </h2>
            )}
            {film}
            {script && (
              <ol ref={list}>
                {r.segments.map((x, i) => (
                  <li
                    key={x.idx}
                    className={`tone-${speakers.indexOf(x.speaker) % 6} ${plays && i === now ? "now" : ""}`}
                  >
                    {r.timed === false ? null : plays ? (
                      <button
                        type="button"
                        className="time"
                        onClick={() => seek(x.start)}
                        aria-label={T(`Play from ${stamp(x.start)}`, `${stamp(x.start)} から再生`)}
                      >
                        {stamp(x.start)}
                      </button>
                    ) : (
                      <span className="time">{stamp(x.start)}</span>
                    )}
                    <Face />
                    <div>
                      <b>{speakerName(r.speakers, x.speaker, words())}</b>
                      <p>{x.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </div>
      {plays && (!picture || stage) && (
        <Player
          segments={r.timed === false ? [] : r.segments}
          summary={s}
          key={picture ? "picture" : "sound"}
          audio={audio}
          src={r.stored ? `/p/${token}/media` : null}
          embed={r.embed}
          stage={picture ? stage : null}
          onNoPicture={() => setFlat(true)}
          duration={r.duration}
          start={0}
          time={time}
          onTime={setTime}
          marks={[]}
          kinds={NO_KINDS}
        />
      )}
    </div>
  );
}
