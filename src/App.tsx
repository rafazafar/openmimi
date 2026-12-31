import { InlineError, Loading } from "./AsyncState";
import { Suspense, useCallback, useEffect, useState } from "react";
import { type Session } from "../shared/accounts";
import { VIEWS, type View } from "../shared/library";
import { accountApi } from "./api/account";
import { ApiError } from "./api/transport";
import { type Where } from "./api/library";
import { AskPage } from "./Ask";
import { EventsPage, IntegrationsPage } from "./Calendar";
import { useFindReturn } from "./QuickFind";
import { Home } from "./Home";
import { ProjectsPage, Records } from "./Library";
import { MeetingPage } from "./Meeting";
import { RecordingPage } from "./recording/RecordingPage";
import { UploadDialog } from "./recording/UploadDialog";
import { message, T, usePrefs } from "./prefs";
import { RecordersPage } from "./recorders";
import { Settings } from "./Settings";
import { Corner, Shell } from "./Shell";
import { Logo } from "./Logo";
import { Provider, useApp } from "./store";
import { Empty, go, Link, usePath } from "./ui";

export function App() {
  usePrefs();
  const [session, setSession] = useState<Session | null>(null),
    [opened, setOpened] = useState(false),
    [error, setError] = useState("");
  const refresh = useCallback(
    () =>
      accountApi.session().then(
        (s) => {
          setSession(s);
          if (s.signedIn) setOpened(true);
        },
        (e) => {
          // Access itself answers here once a sign-in has expired.
          if (e instanceof ApiError && e.status === 401) setSession((s) => s && { ...s, signedIn: false });
          else setError(message(e));
        },
      ),
    [],
  );
  useEffect(() => {
    void refresh();
    const again = () => void refresh();
    addEventListener("signed-out", again);
    return () => removeEventListener("signed-out", again);
  }, [refresh]);
  if (!session)
    return (
      <main className="gate">
        {error ? (
          <>
            <Logo />
            <p role="alert">{error}</p>
            <button className="button" onClick={() => location.reload()}>
              {T("Try again", "再試行")}
            </button>
          </>
        ) : null}
      </main>
    );
  if (session.missing.length)
    return (
      <main className="gate">
        <Logo />
        <p>
          {T(
            `Almost there. The server still needs ${session.missing.join(" and ")}.`,
            `あと少しです。サーバーに ${session.missing.join(" と ")} が必要です。`,
          )}
        </p>
        <p>
          <code>npx wrangler secret put {session.missing[0]}</code>
        </p>
        <p>{T("Run this, then reload the page.", "これを実行してから、ページを再読み込みしてください。")}</p>
      </main>
    );
  // Once open, the app stays mounted behind the sign-in form, so an expired sign-in cannot strand a recording.
  return (
    <>
      {opened && (
        <div hidden={!session.signedIn}>
          <Provider
            session={session}
            refresh={refresh}
            signOut={() =>
              void accountApi
                .logout()
                .then(() => location.assign(session.access ? "/cdn-cgi/access/logout" : "/"))
            }
          >
            <Platform />
          </Provider>
        </div>
      )}
      {!session.signedIn &&
        (session.access ? (
          <Expired onDone={() => void refresh()} />
        ) : (
          <Login onDone={() => void refresh()} />
        ))}
    </>
  );
}

/** Signing in happens in a new tab, so a recording in this one keeps running. */
function Expired({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    addEventListener("focus", onDone);
    return () => removeEventListener("focus", onDone);
  }, [onDone]);
  return (
    <main className="gate">
      <Logo />
      <p>
        {T(
          "You are not signed in. Sign in with Cloudflare Access in a new tab, then come back to this one. A recording in progress keeps going.",
          "サインインしていません。新しいタブで Cloudflare Access にサインインしてから、このタブに戻ってください。録音中の場合、録音は続いています。",
        )}
      </p>
      <a className="button primary" href="/" target="_blank" rel="noopener">
        {T("Sign in", "サインイン")}
      </a>
    </main>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main className="gate">
      <Logo />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await accountApi.login(String(new FormData(e.currentTarget).get("password")));
            onDone();
          } catch (x) {
            setError(message(x));
            setBusy(false);
          }
        }}
      >
        <label htmlFor="password">{T("Password", "パスワード")}</label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
        />
        <button className="button primary" disabled={busy}>
          {T("Sign in", "サインイン")}
        </button>
        <InlineError text={error} />
      </form>
    </main>
  );
}

function Platform() {
  useFindReturn();
  const path = usePath(),
    { busy, show, dialog, folders, recorder, session } = useApp(),
    [dragging, setDragging] = useState(false);
  const [, area = "", rest = "", more = ""] = path.split("/");
  const projectTab =
    (more === "about" || more === "knowledge") && folders?.some((f) => f.id === rest && f.root)
      ? more
      : "records";
  const lost = area === "recording" && !recorder;
  const meeting = area === "m" && !!rest;
  useEffect(() => {
    if (lost) go("/", true);
  }, [lost]);
  const where: Where | "all" | null =
    area === "records" && rest === "all"
      ? "all"
      : area === "records" && rest === "unassigned"
        ? { folder: null }
        : area === "records" && (VIEWS as readonly string[]).includes(rest)
          ? { view: rest as View }
          : area === "folders" && folders?.some((f) => f.id === rest)
            ? { folder: rest }
            : null;
  const files = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const page =
    path === "/" || lost ? (
      <Shell>
        <Home />
      </Shell>
    ) : meeting ? (
      <MeetingPage key={rest} id={rest} />
    ) : area === "events" && !rest ? (
      <Shell>
        <EventsPage />
      </Shell>
    ) : area === "recorders" && !rest ? (
      <Shell>
        <Suspense fallback={<Loading />}>
          <RecordersPage />
        </Suspense>
      </Shell>
    ) : area === "integrations" && !rest ? (
      <Shell>
        <IntegrationsPage />
      </Shell>
    ) : area === "ask" ? (
      <Shell>
        <AskPage id={rest === "project" ? null : rest || null} project={rest === "project" ? more : null} />
      </Shell>
    ) : area === "settings" ? (
      <Settings page={rest} />
    ) : area === "recording" ? (
      <Shell>
        <RecordingPage recorder={recorder!} />
      </Shell>
    ) : area === "records" && !rest ? (
      <Shell>
        <ProjectsPage />
      </Shell>
    ) : where ? (
      <Shell>
        <Records key={path} where={where} projectTab={projectTab} />
      </Shell>
    ) : area === "folders" && !folders ? (
      <Shell>
        <div className="card" />
      </Shell>
    ) : (
      <Shell>
        <div className="card">
          <Empty
            art="folder"
            title={T("Page not found", "ページが見つかりません")}
            action={
              <Link className="button" to="/records">
                {T("Go to Projects", "プロジェクトへ")}
              </Link>
            }
          >
            {T(
              "It may have been deleted, or you may not have access.",
              "削除されたか、アクセス権がない可能性があります。",
            )}
          </Empty>
        </div>
      </Shell>
    );
  return (
    <div
      className="platform"
      onDragOver={(e) => {
        if (files(e)) {
          e.preventDefault();
          setDragging(!busy && !dialog);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!files(e)) return;
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer.files[0];
        if (!busy && !dialog && f) show(<UploadDialog file={f} folder={area === "folders" ? rest : null} />);
      }}
    >
      {page}
      {!meeting && <Corner />}
      {/* A dialog left open would block the sign-in form. */}
      {session.signedIn && dialog}
      {dragging && <div className="drop">{T("Drop to upload", "ドロップしてアップロード")}</div>}
    </div>
  );
}
