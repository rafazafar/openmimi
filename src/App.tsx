import { useCallback, useEffect, useRef, useState } from "react";
import { clock } from "../shared/transcript";
import { isWorking, type Language, type MeetingListItem, type Session } from "../shared/types";
import { api, ApiError, upload } from "./api";
import { MeetingPage } from "./Meeting";
import { discard, handOver, record, type Recorder, type Saved, unsaved } from "./recorder";
import { Recording, Start } from "./Start";

const idFromPath = () => /^\/m\/([\w-]+)$/.exec(location.pathname)?.[1] ?? null;
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const [session, setSession] = useState<Session | null>(null), [opened, setOpened] = useState(false), [error, setError] = useState("");
  const refresh = useCallback(() => { api.session().then((s) => { setSession(s); if (s.signedIn) setOpened(true); }, (e) => {
    // Access itself answers here once a sign-in has expired.
    if (e instanceof ApiError && e.status === 401) setSession((s) => s && { ...s, signedIn: false }); else setError(message(e));
  }); }, []);
  useEffect(() => {
    refresh();
    addEventListener("signed-out", refresh);
    return () => removeEventListener("signed-out", refresh);
  }, [refresh]);
  if (!session) return <main className="gate">{error ? <p role="alert">{error}</p> : null}</main>;
  if (session.missing.length) return (
    <main className="gate"><h1>OpenMimi</h1><p>Almost there. The server still needs {session.missing.join(" and ")}.</p>
      <p>Run <code>npx wrangler secret put {session.missing[0]}</code>, then reload this page.</p></main>
  );
  // Once open, the app stays mounted behind the sign-in form, so an expired sign-in cannot strand a recording.
  return <>
    {opened && <div hidden={!session.signedIn}><Home summaries={session.summaries} onSignOut={() => void api.logout().then(() => location.assign(session.access ? "/cdn-cgi/access/logout" : "/"))} /></div>}
    {!session.signedIn && (session.access ? <Expired onDone={refresh} /> : <Login onDone={refresh} />)}
  </>;
}

/** Signing in happens in a new tab, so a recording in this one keeps running. */
function Expired({ onDone }: { onDone: () => void }) {
  useEffect(() => { addEventListener("focus", onDone); return () => removeEventListener("focus", onDone); }, [onDone]);
  return (
    <main className="gate">
      <h1>OpenMimi</h1>
      <p>You are not signed in. Sign in with Cloudflare Access in a new tab, then come back to this one. A recording in progress keeps going.</p>
      <a className="button primary" href="/" target="_blank" rel="noopener">Sign in</a>
    </main>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  return (
    <main className="gate">
      <h1>OpenMimi</h1>
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError("");
        try { await api.login(String(new FormData(e.currentTarget).get("password"))); onDone(); }
        catch (x) { setError(message(x)); setBusy(false); }
      }}>
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required autoFocus />
        <button className="primary" disabled={busy}>Sign in</button>
        {error && <p role="alert" className="problem">{error}</p>}
      </form>
    </main>
  );
}

type Transfer = { name: string; fraction: number };

function Home({ summaries, onSignOut }: { summaries: boolean; onSignOut: () => void }) {
  const [id, setId] = useState(idFromPath), [query, setQuery] = useState("");
  const [meetings, setMeetings] = useState<MeetingListItem[] | null>(null);
  const [recorder, setRecorder] = useState<Recorder | null>(null), [transfer, setTransfer] = useState<Transfer | null>(null);
  const [rescued, setRescued] = useState<Saved[]>([]), [problem, setProblem] = useState("");
  const [language, setLanguage] = useState<Language>("ja+en"), [dragging, setDragging] = useState(false);

  const go = useCallback((next: string | null) => { history.pushState(null, "", next ? `/m/${next}` : "/"); setId(next); }, []);
  useEffect(() => { const back = () => setId(idFromPath()); addEventListener("popstate", back); return () => removeEventListener("popstate", back); }, []);

  const asked = useRef(0), deleted = useRef(new Set<string>());
  const reload = useCallback(async () => {
    const mine = ++asked.current;
    try { const list = await api.list(query); if (mine === asked.current) setMeetings(list.filter((m) => !deleted.current.has(m.id))); }
    catch (e) { if (mine === asked.current) setProblem(message(e)); }
  }, [query]);
  useEffect(() => { const t = setTimeout(() => void reload(), query ? 200 : 0); return () => clearTimeout(t); }, [reload, query]);
  const working = meetings?.some((m) => isWorking(m.status)) ?? false;
  useEffect(() => { if (!working) return; const t = setInterval(() => void reload(), 3000); return () => clearInterval(t); }, [working, reload]);

  /** Takes the meeting off the screen at once, and brings it back if the server could not delete it. */
  const remove = async (gone: string, name: string) => {
    deleted.current.add(gone); setMeetings((list) => list && list.filter((m) => m.id !== gone)); go(null);
    try { await api.remove(gone); }
    catch (e) { deleted.current.delete(gone); setProblem(`“${name}” was not deleted. ${message(e)}`); void reload(); }
  };

  const findRescued = useCallback(() => { unsaved().then(setRescued, () => undefined); }, []);
  useEffect(findRescued, [findRescued]);

  const busy = Boolean(recorder || transfer);
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [busy]);

  const send = useCallback(async (file: File) => {
    setProblem(""); setTransfer({ name: file.name, fraction: 0 });
    try { const made = await upload(file, file.name, language, (fraction) => setTransfer({ name: file.name, fraction })); go(made); return true; }
    catch (e) { setProblem(`${file.name} was not uploaded. ${message(e)}`); return false; }
    finally { setTransfer(null); void reload(); }
  }, [language, go, reload]);
  const sendSaved = async (saved: Saved) => { await handOver(saved, send).catch((e) => setProblem(message(e))); findRescued(); };

  const start = async (source: { mic: boolean; tab: boolean }) => {
    setProblem("");
    try { setRecorder(await record(source, setProblem)); } catch (e) { setProblem(message(e)); }
  };
  const finish = async (keep: boolean) => {
    const r = recorder!;
    await r.stop(); setRecorder(null);
    if (keep) await sendSaved(r.saved); else { await discard(r.saved.id); findRescued(); }
  };

  const canDrop = !busy;
  return (
    <div className={`app ${id || recorder ? "at-detail" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(canDrop); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (canDrop && f) void send(f); }}>
      <nav aria-label="Meetings">
        <header>
          <a className="brand" href="/" onClick={(e) => { e.preventDefault(); go(null); }}>OpenMimi</a>
          <button className="quiet" onClick={onSignOut} disabled={busy}>Sign out</button>
        </header>
        <button className="primary new" onClick={() => go(null)} aria-current={!id && !recorder ? "page" : undefined}>{recorder ? "Recording…" : "New meeting"}</button>
        <input type="search" aria-label="Search titles and transcripts" placeholder="Search titles and transcripts" value={query} onChange={(e) => setQuery(e.target.value)} />
        {meetings && !meetings.length && <p className="hint">{query ? "Nothing matches that search." : "Your meetings will be listed here."}</p>}
        <ul>
          {meetings?.map((m) => (
            <li key={m.id}>
              <a href={`/m/${m.id}`} aria-current={m.id === id ? "page" : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(m.id); }}>
                <span className="name">{m.name}</span>
                <span className="meta">{status(m)}</span>
                {m.match && <span className="match">{around(m.match, query)}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <main>
        {problem && <div className="notice problem" role="alert"><p>{problem}</p><button className="quiet" onClick={() => setProblem("")}>Dismiss</button></div>}
        {!busy && rescued.map((r) => (
          <div className="notice" key={r.id}>
            <p>The recording you started {new Date(r.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} was never uploaded.</p>
            <button onClick={() => void sendSaved(r)}>Upload it</button>
            <button className="quiet" onClick={() => { if (confirm("Delete this recording? It cannot be recovered.")) void discard(r.id).then(findRescued); }}>Delete</button>
          </div>
        ))}
        {transfer && <div className="notice" role="status"><p>Uploading {transfer.name}. Keep this tab open.</p><progress value={transfer.fraction} aria-label="Upload progress" /></div>}
        {recorder && !id ? <Recording recorder={recorder} onFinish={finish} />
          : id ? <MeetingPage key={id} id={id} name={meetings?.find((m) => m.id === id)?.name} summaries={summaries} onBack={() => go(null)} onChanged={reload} onDelete={(name) => void remove(id, name)} />
          : <Start language={language} onLanguage={setLanguage} disabled={busy} onRecord={start} onFile={(f) => void send(f)} />}
      </main>
      {dragging && <div className="drop">Drop to transcribe</div>}
    </div>
  );
}

function status(m: MeetingListItem) {
  const day = new Date(m.createdAt).toLocaleDateString([], { month: "short", day: "numeric" });
  const state = { uploading: "Upload not finished", transcribing: "Transcribing…", summarizing: "Summarizing…", failed: "Failed", ready: m.duration ? clock(m.duration) : "" }[m.status];
  return state ? `${day} · ${state}` : day;
}
/** Shows the words around a search hit, because the hit may be far into a long paragraph. */
function around(text: string, query: string) {
  const q = query.trim(), at = text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return text;
  const from = Math.max(0, at - 14);
  return <>{from > 0 && "…"}{text.slice(from, at)}<mark>{text.slice(at, at + q.length)}</mark>{text.slice(at + q.length, at + q.length + 40)}</>;
}
