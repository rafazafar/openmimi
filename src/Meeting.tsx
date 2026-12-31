import { botError, StopBot } from "./Runners";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon as Solar } from "@iconify/react/offline";
import targetIcon from "@iconify-icons/solar/target-linear";
import globe from "@iconify-icons/solar/global-linear";
import arrow from "@iconify-icons/solar/alt-arrow-down-linear";
import { saveVersion, selectVersion } from "../shared/summaryVersions";
import type { Bookmark } from "../shared/notes";
import { readLink } from "../shared/links";
import { clock, exportMeeting, exportMinutes } from "../shared/transcript";
import { ENGINES } from "../shared/accounts";
import { folderPath } from "../shared/library";
import { isWorking, type Language, type Meeting } from "../shared/meetings";
import { accountApi } from "./api/account";
import { knowledgeApi } from "./api/knowledge";
import { meetingsApi } from "./api/meetings";
import { minutesApi } from "./api/minutes";
import { reportsApi } from "./api/reports";
import { notesApi } from "./api/notes";
import { sharingApi } from "./api/sharing";
import { AskPanel } from "./Ask";
import { InsightsPanel } from "./Insights";
import { Confirm } from "./Confirm";
import { exportItems, mediaItem, save, shareItem, useActions } from "./Library";
import { Divider } from "./Divider";
import type { Media } from "./embed";
import { FindPanel } from "./Find";
import { MinutesPane } from "./minutes";
import { languageChoices, RetryMeet } from "./New";
import { AttachmentsDialog, BookmarksPanel, CommentsPanel, type Target, useKinds } from "./Notes";
import { Player } from "./Player";
import { RecordingVideo } from "./RecordingVideo";
import { MicrophoneSetup } from "./MicrophoneSetup";
import { length, message, said, spokenName, T, usePrefs, when, words } from "./prefs";
import { Corner, NavigationDrawer } from "./Shell";
import { seenName, useApp } from "./store";
import { type Jump, type Seeking, type SpeakerSuggestion, Transcript } from "./Transcript";
import { useTranslation, withTranslation } from "./Translate";
import {
  Dialog,
  Empty,
  FileIcon,
  go,
  Icon,
  IconButton,
  type IconName,
  Link,
  Menu,
  type MenuItem,
  Select,
  SharedTag,
  Star,
  Tabs,
  useMedia,
  useWide,
} from "./ui";

/** What is open next to the transcript. The minutes move in with the transcript when something else takes their place. */
type Panel = "ask" | "marks" | "comments" | "insights";
type Side = "minutes" | Panel | null;
const PANELS = (): [Panel, IconName, string][] => [
  ["ask", "spark", T("Ask AI", "AIに質問")],
  ["marks", "mark", T("Bookmarks", "ブックマーク")],
  ["comments", "comment", T("Comments", "コメント")],
  ["insights", "pie", T("Insights", "分析")],
];

export function MeetingPage({ id }: { id: string }) {
  const { changed, folders, show, version, say, session, people, rescued, sendSaved } = useApp(),
    actions = useActions(),
    { lang, minutesFirst } = usePrefs();
  const [notifyReady, setNotifyReady] = useState(false),
    [knownSpeakers, setKnownSpeakers] = useState<SpeakerSuggestion[]>([]),
    [projectPeople, setProjectPeople] = useState<SpeakerSuggestion[]>([]),
    wasWorking = useRef(false);
  const fromKnowledge = new URLSearchParams(location.search),
    knowledgeProject = folders?.find((folder) => folder.root && folder.id === fromKnowledge.get("knowledge")),
    knowledgeEntry = fromKnowledge.get("entry"),
    initialQuery = (fromKnowledge.get("q") ?? "").trim();
  const [record, setM] = useState<Meeting | null>(null),
    [problem, setProblem] = useState(""),
    [side, setSide] = useState<Side>("minutes"),
    [tab, setTab] = useState<"transcript" | "minutes">("transcript"),
    [nav, setNav] = useState(false);
  const preference = "openmimi.minutes." + id;
  const [language, setLanguage] = useState(() => {
    try {
      return localStorage.getItem(preference);
    } catch {
      return null;
    }
  });
  const choose = (key: string) => {
    setLanguage(key);
    try {
      localStorage.setItem(preference, key);
    } catch {
      /* Storage is optional. */
    }
  };
  const m = useMemo(() => {
    if (!record) return null;
    const preferred = minutesFirst === "display" ? lang : minutesFirst;
    const initial = preferred === "default" ? record : selectVersion(record, preferred);
    return language === null ? initial : selectVersion(initial, language);
  }, [record, language, lang, minutesFirst]);
  const audio = useRef<Media>(null),
    start = useRef(Number(/^#t=([\d.]+)$/.exec(location.hash)?.[1] ?? 0)),
    [time, setTime] = useState(start.current),
    [following, setFollowing] = useState(true),
    [jump, setJump] = useState<Jump>({ t: start.current, n: start.current ? 1 : 0 });

  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    return meetingsApi.get(id).then(
      (x) => {
        if (mine !== asked.current) return;
        setM(x);
        if (!x.segments.length && x.summary) setTab("minutes");
        setProblem("");
        document.title = `${x.name} · OpenMimi`;
      },
      (e) => {
        if (mine === asked.current) setProblem(message(e));
      },
    );
  }, [id]);
  useEffect(() => {
    void load();
  }, [load, version]);
  const working = m !== null && (isWorking(m.status) || !!m.bot);
  useEffect(() => {
    if (wasWorking.current && !working && m && notifyReady && typeof Notification !== "undefined") {
      setNotifyReady(false);
      if (Notification.permission === "granted")
        new Notification(m.name, {
          body:
            m.status === "failed"
              ? T(
                  "Processing failed. Open the meeting to retry.",
                  "処理に失敗しました。開いて再試行してください。",
                )
              : T("Transcript and minutes are ready.", "文字起こしと議事録の準備ができました。"),
        });
    }
    wasWorking.current = working;
  }, [working, m, notifyReady]);
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 2500);
    return () => {
      clearInterval(t);
      changed();
    };
  }, [working, load, changed]);

  /** Runs a change, then shows what the server now holds. */
  const change = useCallback(
    async (job: Promise<unknown>) => {
      try {
        await job;
        await load();
        changed();
        return true;
      } catch (e) {
        say(message(e), true);
        return false;
      }
    },
    [load, changed, say],
  );

  const link = m?.link ? readLink(m.link) : null,
    embed = useMemo(
      () =>
        m && !m.stored && link && link.kind !== "file" && link.video
          ? { site: link.kind, video: link.video }
          : null,
      [m?.stored, m?.link],
    );
  const [stage, setStage] = useState<HTMLElement | null>(null),
    [flat, setFlat] = useState(false),
    [videoHidden, setVideoHidden] = useState(false),
    picture =
      m !== null &&
      m.status !== "uploading" &&
      !flat &&
      (embed !== null || (m.stored && m.contentType.startsWith("video/")));
  const narrow = useMedia("(max-width: 599px)"),
    compactTools = picture && narrow;
  const videoColumns = useMedia("(min-width: 961px)");
  const wide = useWide() && (!picture || videoColumns);
  const seek = useCallback((t: number) => {
    setFollowing(true);
    const a = audio.current;
    if (a) {
      a.currentTime = t;
      void a.play().catch(() => undefined);
    }
  }, []);
  /** Plays from a moment and brings its line into view, wherever the transcript is hidden. */
  const visit = useCallback(
    (t: number) => {
      seek(t);
      setTime(t);
      setTab("transcript");
      setJump((j) => ({ t, n: j.n + 1 }));
      if (!wide) setSide("minutes");
    },
    [seek, wide],
  );
  const speakers = useMemo(
    () =>
      [...new Set(m?.segments.map((s) => s.speaker))].sort((a, b) =>
        a.localeCompare(b, "en", { numeric: true }),
      ),
    [m?.segments],
  );
  const edit = useCallback(
    (idx: number, c: { text: string; speaker: string }) => change(meetingsApi.editSegment(id, idx, c)),
    [change, id],
  );
  const rename = useCallback(
    (speaker: string, name: string, personId?: string | null) =>
      change(meetingsApi.nameSpeaker(id, speaker, name, personId)),
    [change, id],
  );

  const name = m?.name ?? seenName(id),
    path = folders && m ? folderPath(folders, m.folderId) : [],
    rootProjectId = path[0]?.root ? path[0].id : null,
    hasText = Boolean(m?.segments.length),
    kept = m !== null && m.stored && m.status !== "uploading",
    edits = m?.level === 2,
    deleteHint = m?.bot
      ? T("Stop the meeting bot first.", "先に会議ボットを停止してください。")
      : m?.status === "uploading"
        ? T("Wait for the upload to finish.", "アップロードの完了を待ってください。")
        : undefined,
    settled = m !== null && edits && !working && m.status !== "uploading",
    canTranscribe = settled && (kept || !!m.link);
  useEffect(() => {
    let stale = false;
    accountApi
      .speakerPeople()
      .then((list) => {
        if (!stale)
          setKnownSpeakers(
            list.map((p) => ({
              id: p.id,
              name: p.name,
              hint:
                p.meetings > 0 ? T(`${p.meetings} meetings`, `${p.meetings}件の記録`) : T("People", "話者"),
            })),
          );
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [version]);
  useEffect(() => {
    if (!rootProjectId) {
      setProjectPeople([]);
      return;
    }
    let stale = false;
    knowledgeApi
      .get(rootProjectId)
      .then((data) => {
        if (!stale)
          setProjectPeople(
            data.entries
              .filter((e) => e.kind === "person" && !e.dismissed)
              .map((e) => ({ name: e.title, hint: T("Project", "プロジェクト") })),
          );
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [rootProjectId, version]);
  const speakerSuggestions = useMemo<SpeakerSuggestion[]>(
    () => [
      ...knownSpeakers,
      ...projectPeople,
      ...people.map((p) => ({ name: p.name, hint: T("Member", "メンバー") })),
    ],
    [knownSpeakers, projectPeople, people],
  );
  const current =
    m && m.timed !== false && (m.stored || m.link)
      ? m.segments.findLastIndex((s) => s.start <= time + 0.05)
      : -1;
  const transcribeWith = (choice: Language) =>
    show(
      <AgainDialog
        language={choice}
        hasText={hasText || !!m?.summary}
        namedSpeakers={Object.keys(m?.speakers ?? {}).length}
        onRun={(l) => void change(meetingsApi.transcribe(id, l))}
      />,
    );
  const again = () => {
    if (m) transcribeWith(m.language);
  };
  const copy = () =>
    void navigator.clipboard.writeText(exportMeeting(asShown(), "md", words())).then(
      () => {
        reportsApi.exported(id, "copy");
        say(T("Transcript and minutes copied.", "文字起こしと議事録をコピーしました。"));
      },
      () => say(T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"), true),
    );
  const copyMinutes = () =>
    void navigator.clipboard.writeText(exportMinutes(asShown(), location.origin)).then(
      () => {
        reportsApi.exported(id, "copy");
        say(T("Minutes copied.", "議事録をコピーしました。"));
      },
      () => say(T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"), true),
    );

  const kinds = useKinds(),
    kindsRef = useMemo(() => kinds, [JSON.stringify(kinds.all)]),
    [finding, setFinding] = useState(Boolean(initialQuery)),
    [seeking, setSeeking] = useState<Seeking>(null),
    [target, setTarget] = useState<Target>(null),
    [fresh, setFresh] = useState<string | null>(null);
  const look = useCallback((s: Seeking, start: number | null) => {
    setSeeking(s);
    if (start !== null) setJump((j) => ({ t: start, idx: s?.now?.idx, n: j.n + 1 }));
  }, []);
  const find = () => {
      setTab("transcript");
      if (!wide) setSide("minutes");
      setFinding(true);
    },
    attach = () =>
      show(<AttachmentsDialog id={id} name={m!.name} edits={Boolean(edits)} onChange={() => void load()} />);
  const copyText = useCallback(
    (t: string) =>
      void navigator.clipboard.writeText(t).then(
        () => say(T("Copied.", "コピーしました。")),
        () => say(T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"), true),
      ),
    [say],
  );
  const bookmark = useCallback(
    async (at: number, kind: string) => {
      let made = "";
      if (
        await change(
          notesApi.bookmark(id, kind, at).then((x) => {
            made = x;
          }),
        )
      )
        say(T(`Bookmarked at ${clock(at)}.`, `${clock(at)} にブックマークしました。`), false, {
          label: T("Add a note", "メモを追加"),
          run: () => {
            setFresh(made);
            setSide("marks");
          },
        });
    },
    [change, id, say],
  );
  const removeBookmark = useCallback(
    async (b: Bookmark) => {
      if (await change(notesApi.removeBookmark(id, b.id))) {
        say(
          T(`Removed bookmark at ${clock(b.at)}.`, `${clock(b.at)} のブックマークを削除しました。`),
          false,
          {
            label: T("Undo", "元に戻す"),
            run: () => void change(notesApi.bookmark(id, b.kind, b.at, b.note)),
          },
        );
      }
    },
    [change, id, say],
  );
  const comment = useCallback((t: Target) => {
    setTarget(t);
    setSide("comments");
  }, []);
  const merge = useCallback((idx: number) => void change(meetingsApi.merge(id, idx)), [change, id]);
  const mergeAll = () =>
    show(
      <Confirm
        title={T("Merge lines by the same speaker?", "同じ話者の行を結合しますか？")}
        action={T("Merge", "結合")}
        plain
        onYes={() =>
          void change(
            meetingsApi
              .merge(id)
              .then((n) =>
                say(
                  n
                    ? T(`Merged ${n} ${n === 1 ? "line" : "lines"}.`, `${n}行を結合しました。`)
                    : T("There was nothing to merge.", "結合できる行はありませんでした。"),
                ),
              ),
          )
        }
      >
        {T(
          "Neighboring lines by one speaker become a single line. To split them again you would have to re-transcribe.",
          "続けて話した同じ話者の行が1行になります。元に戻すには再度文字起こしが必要です。",
        )}
      </Confirm>,
    );
  const translation = useTranslation(m, settled || (edits && m?.status === "summarizing" && !m.bot), load),
    asShown = () => withTranslation(m!, translation.shown);
  const downloads: MenuItem[] =
    m && (hasText || m.summary || kept)
      ? [
          ...(hasText || m.summary
            ? exportItems((f) => {
                save(m.name, f, exportMeeting(asShown(), f, words()));
                reportsApi.exported(id, f);
              }, m)
            : []),
          kept && mediaItem(m),
        ]
      : [];
  const followLabel = T("Follow playback", "再生位置に戻る");
  const followButton = picture && hasText && !following && (
    <button
      type="button"
      className="follow-playback"
      aria-label={followLabel}
      title={followLabel}
      onClick={() => {
        setFollowing(true);
        setJump((j) => ({ t: time, n: j.n + 1 }));
      }}
    >
      <Solar icon={targetIcon} width={18} />
      <span>{followLabel}</span>
    </button>
  );
  const beside = side === "minutes",
    minutes = m && (
      <MinutesPane
        m={m}
        edits={Boolean(edits)}
        onSeek={visit}
        current={m.segments[current]?.idx}
        choose={choose}
        onSaved={({ summary, rev, language }) =>
          setM((x) => (x && rev >= x.rev ? { ...saveVersion(x, language, summary), rev } : x))
        }
        onReload={() => void load()}
        run={change}
      />
    );
  const together = !beside || !wide,
    panel = PANELS().find(([k]) => k === side),
    shut = () => setSide("minutes"),
    tone = (s: string) => speakers.indexOf(s) % 6;
  const panelHead = (more?: ReactNode) => (
    <header>
      <Icon n={panel![1]} />
      <h2>{panel![2]}</h2>
      {more}
      <IconButton icon="x" label={T("Close", "閉じる")} onClick={shut} />
    </header>
  );
  return (
    <div className={`meeting ${side ? "" : "no-side"}${picture ? " with-video" : ""}`}>
      {nav && <NavigationDrawer close={() => setNav(false)} />}
      <header>
        <IconButton
          icon="menu"
          label={T("Menu", "メニュー")}
          aria-expanded={nav}
          aria-haspopup="dialog"
          onClick={() => setNav(!nav)}
        />
        <div className="about">
          <p className="crumbs">
            <Icon n="project" size={14} />
            <Link to="/records">{T("Projects", "プロジェクト")}</Link>
            {path.map((f) => (
              <span key={f.id}>
                <Icon n="right" size={12} />
                <Link to={`/folders/${f.id}`}>{f.name}</Link>
              </span>
            ))}
          </p>
          {knowledgeProject && knowledgeEntry && (
            <Link
              className="link knowledge-return"
              to={`/folders/${encodeURIComponent(knowledgeProject.id)}/knowledge#${new URLSearchParams({ entry: knowledgeEntry })}`}
            >
              {T("Back to project knowledge", "プロジェクトのナレッジに戻る")}
            </Link>
          )}
          <div className="title">
            {m && edits ? (
              <Title name={m.name} onSave={(t) => change(meetingsApi.rename(id, t))} />
            ) : (
              <h1>{name}</h1>
            )}
            {m && (
              <p className="meta">
                {compactTools ? (
                  <time dateTime={new Date(m.createdAt).toISOString()} title={when(m.createdAt)}>
                    {new Date(m.createdAt).toLocaleDateString(lang, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </time>
                ) : (
                  <>
                    <FileIcon type={m.contentType} />
                    <span>{when(m.createdAt)}</span>
                    {m.duration !== null && <span>{length(m.duration)}</span>}
                    {wide && <span>{spokenName(m.language)}</span>}
                  </>
                )}
              </p>
            )}
            {m?.isPublic && <SharedTag />}
          </div>
        </div>
        {m && (
          <div className="toolbar" role="toolbar" aria-label={T("Record actions", "記録の操作")}>
            <IconButton
              icon="panel"
              label={
                beside
                  ? T("Show minutes in a tab", "議事録をタブで表示")
                  : T("Show minutes on the side", "議事録を横に表示")
              }
              aria-pressed={beside}
              className="wide-only"
              onClick={() => setSide(beside ? null : "minutes")}
            />
            <Star
              on={m.starred}
              className="wide-only"
              onChange={(on) => void change(sharingApi.star("meetings", id, on))}
            />
            <button
              type="button"
              className="button wide-only"
              onClick={(e) => actions.share("meetings", m, e.currentTarget)}
            >
              <Icon n="share" />
              {T("Share", "共有")}
            </button>
            <button
              type="button"
              className="button wide-only roomy"
              title={T("Find & replace", "検索と置換")}
              disabled={!hasText}
              aria-expanded={finding}
              onClick={() => (finding ? setFinding(false) : find())}
            >
              <Icon n="replace" />
              <span>{T("Find & replace", "検索と置換")}</span>
            </button>
            <span className="badged wide-only">
              <IconButton icon="clip" label={T("Attachments", "添付ファイル")} onClick={attach} />
              {m.notes.attachments.length > 0 && <i>{m.notes.attachments.length}</i>}
            </span>
            {!compactTools && downloads.length > 0 && (
              <Menu label={T("Download", "ダウンロード")} items={downloads}>
                <IconButton icon="download" label={T("Download", "ダウンロード")} />
              </Menu>
            )}
            {edits && !compactTools && (
              <IconButton
                icon="folderMove"
                label={T("Move to project or folder", "プロジェクト・フォルダに移動")}
                onClick={() => actions.askMove([m])}
              />
            )}
            <Menu
              label={T("More", "その他")}
              footer={
                edits && {
                  label: T("Delete recording", "録音を削除"),
                  icon: "trash",
                  danger: true,
                  hint: deleteHint,
                  why: deleteHint,
                  run: deleteHint ? undefined : () => actions.remove([m]),
                }
              }
              items={[
                edits && { label: T("Rename", "名前を変更"), icon: "edit", run: () => actions.rename(m) },
                edits && { label: T("Move", "移動"), icon: "folderMove", run: () => actions.askMove([m]) },
                {
                  label: m.starred ? T("Remove star", "スターを外す") : T("Star", "スターを付ける"),
                  icon: "star",
                  run: () => void change(sharingApi.star("meetings", id, !m.starred)),
                },
                ...(compactTools && downloads.length
                  ? [null, { head: T("Download", "ダウンロード") }, ...downloads, null]
                  : []),
                ...PANELS().map(([k, icon, label]): MenuItem => ({ label, icon, run: () => setSide(k) })),
                null,
                m.link !== null && {
                  label: T("Open the original", "元のページを開く"),
                  icon: "link",
                  run: () => window.open(m.link!, "_blank", "noopener,noreferrer"),
                },
                !!m.summary && { label: T("Copy minutes", "議事録をコピー"), icon: "copy", run: copyMinutes },
                hasText && { label: T("Copy all", "すべてコピー"), icon: "copy", run: copy },
                canTranscribe && {
                  label: T("Re-transcribe", "再度文字起こし"),
                  icon: "redo",
                  run: again,
                },
                null,
                shareItem(actions, "meetings", m),
                hasText && { label: T("Find & replace", "検索と置換"), icon: "replace", run: find },
                {
                  label: T("Attachments", "添付ファイル"),
                  icon: "clip",
                  hint: m.notes.attachments.length ? String(m.notes.attachments.length) : undefined,
                  run: attach,
                },
                hasText &&
                  settled && {
                    label: T("Merge lines by the same speaker", "同じ話者の行を結合"),
                    icon: "merge",
                    run: mergeAll,
                  },
              ]}
            >
              <IconButton icon="more" label={T("More", "その他")} />
            </Menu>
          </div>
        )}
      </header>
      <MicrophoneSetup />

      {problem && (
        <div className="notice bad" role="alert">
          <Icon n="alert" />
          <p>{problem}</p>
          <button
            className="button"
            onClick={() => {
              setProblem("");
              void load();
            }}
          >
            {T("Try again", "再試行")}
          </button>
        </div>
      )}
      {m?.error && (
        <div className="notice bad" role="alert">
          <Icon n="alert" />
          <p>
            {botError(m.error) ?? said(m.error)}
            {failureHint(m.error) && <small className="error-hint"> {failureHint(m.error)}</small>}
          </p>
          <div className="notice-actions">
            {m.retryMeetUrl && !m.bot && (
              <RetryMeet url={m.retryMeetUrl} folder={m.folderId} language={m.language} />
            )}
            {edits && !working && !hasText && (kept || m.link) && (
              <button
                type="button"
                className="button primary"
                onClick={() => void change(meetingsApi.transcribe(id, m.language))}
              >
                {T("Retry transcription", "文字起こしを再試行")}
              </button>
            )}
            {edits && !working && hasText && !m.summary && session.summaries && (
              <button
                type="button"
                className="button primary"
                onClick={() =>
                  void change(minutesApi.summarize(id, { language: m.minutesLanguage, template: m.template }))
                }
              >
                {T("Retry minutes", "議事録を再試行")}
              </button>
            )}
            {session.admin && !botError(m.error) && (
              <button type="button" className="button" onClick={() => go("/settings/ai")}>
                {T("AI settings", "AI 設定")}
              </button>
            )}
          </div>
        </div>
      )}
      {m && (m.status === "uploading" || isWorking(m.status)) && !m.bot && (
        <PipelineBar
          status={m.status}
          summaries={session.summaries}
          notify={notifyReady}
          onNotify={async () => {
            if (notifyReady) return setNotifyReady(false);
            if (typeof Notification === "undefined") return;
            const perm =
              Notification.permission === "granted"
                ? "granted"
                : await Notification.requestPermission().catch(() => "denied" as const);
            if (perm === "granted") {
              setNotifyReady(true);
              say(T("We will notify you when this meeting is ready.", "処理が完了したら通知します。"));
            } else {
              say(
                T(
                  "Browser notifications are blocked for this site.",
                  "このサイトの通知がブロックされています。",
                ),
                true,
              );
            }
          }}
        />
      )}
      {m?.bot ? (
        <StopBot id={m.id} phase={m.bot} owner={!session.accounts || session.me?.id === m.ownerId} />
      ) : (
        m?.status === "uploading" && (
          <StuckUploadNotice
            m={m}
            rescued={rescued}
            edits={Boolean(edits)}
            onResume={async (saved) => {
              await sendSaved(saved);
              if (edits) await meetingsApi.remove(m.id).catch(() => undefined);
            }}
            onDelete={() => void actions.remove([m])}
          />
        )
      )}

      <div className="desk">
        <section
          className={`card script ${together && tab === "minutes" ? "showing-minutes" : ""}`}
          aria-label={together && tab === "minutes" ? T("Minutes", "議事録") : T("Transcript", "文字起こし")}
        >
          {picture && (
            <RecordingVideo
              mount={setStage}
              hidden={videoHidden}
              hide={() => setVideoHidden(true)}
              portrait={embed?.site === "tiktok"}
            />
          )}
          {together && (
            <div className="script-tabs">
              <Tabs
                value={tab}
                onChange={setTab}
                label={T("View", "表示")}
                options={[
                  ["transcript", T("Transcript", "文字起こし")],
                  ["minutes", T("Minutes", "議事録")],
                ]}
              />
              {(!wide || picture) && tab === "transcript" && m && (
                <div className="script-actions">
                  {followButton}
                  {canTranscribe ? (
                    <SpokenPicker language={m.language} choose={transcribeWith} />
                  ) : (
                    <small>
                      {m.importedTranscript
                        ? T("Imported transcript", "取り込んだ文字起こし")
                        : spokenName(m.language)}
                    </small>
                  )}
                  {translation.control}
                </div>
              )}
            </div>
          )}
          {together && tab === "minutes" ? (
            <div className="minutes">{minutes}</div>
          ) : !m ? (
            !problem && (
              <div className="skeleton lines" role="status" aria-label={T("Loading", "読み込み中")}>
                {Array.from({ length: 5 }, (_, i) => (
                  <i key={i} />
                ))}
              </div>
            )
          ) : (
            <>
              {wide && !(picture && together) && (
                <div className="by">
                  {followButton}
                  {hasText && (
                    <span>
                      {m.importedTranscript ? (
                        T("Imported transcript", "取り込んだ文字起こし")
                      ) : (
                        <>
                          {T("Transcript by", "文字起こし:")}{" "}
                          <b>
                            {session.speechModel &&
                            !["scribe_v3", "@cf/deepgram/nova-3"].includes(session.speechModel)
                              ? session.speechModel
                              : ENGINES[session.speech]}
                          </b>
                        </>
                      )}
                    </span>
                  )}
                  {canTranscribe && (
                    <button
                      type="button"
                      className="link"
                      aria-label={T("Re-transcribe", "再度文字起こし")}
                      onClick={again}
                    >
                      <Icon n="redo" size={14} />
                      {T("Re-transcribe", "再度文字起こし")}
                    </button>
                  )}
                  {!edits ? (
                    <small>{T("View only", "閲覧のみ")}</small>
                  ) : (
                    hasText &&
                    !working &&
                    !m.translations.length && (
                      <small>
                        {T("Double-click the transcript to edit", "ダブルクリックで編集できます")}
                      </small>
                    )
                  )}
                  {translation.control}
                </div>
              )}
              {translation.bar}
              {m.status === "transcribing" && (
                <div className="waiting" role="status">
                  <span className="spin" aria-hidden="true" />
                  <b>{T("Transcribing", "文字起こし中")}</b>
                  <p>
                    {T(
                      "An hour of audio usually takes a few minutes. You can close this page.",
                      "1時間の音声なら、通常は数分で完了します。このページを閉じても問題ありません。",
                    )}
                  </p>
                </div>
              )}
              {m.status === "failed" && !hasText && (
                <Empty
                  art="wave"
                  title={T("No transcript", "文字起こしはありません")}
                  action={
                    edits && (kept || m.link) ? (
                      <div className="row">
                        <button
                          type="button"
                          className="button primary"
                          onClick={() => void change(meetingsApi.transcribe(id, m.language))}
                        >
                          <Icon n="redo" size={14} />
                          {T("Retry transcription", "文字起こしを再試行")}
                        </button>
                        {session.admin && (
                          <button type="button" className="button" onClick={() => go("/settings/ai")}>
                            {T("Switch AI provider", "AI プロバイダーを変更")}
                          </button>
                        )}
                      </div>
                    ) : undefined
                  }
                >
                  {T(
                    "Transcribing this recording failed. You can try again, or delete it.",
                    "この録音の文字起こしに失敗しました。もう一度試すか、削除してください。",
                  )}
                </Empty>
              )}
              {hasText && (
                <Transcript
                  m={m}
                  speakers={speakers}
                  suggestions={speakerSuggestions}
                  current={current}
                  audio={audio}
                  jump={jump}
                  following={picture ? following : undefined}
                  onRead={() => setFollowing(false)}
                  locked={working || !edits}
                  lang={lang}
                  seeking={seeking}
                  translation={translation.shown}
                  kinds={kindsRef}
                  onSeek={seek}
                  onEdit={edit}
                  onRename={rename}
                  onComment={comment}
                  onMerge={merge}
                  onBookmark={bookmark}
                  onRemoveBookmark={removeBookmark}
                  onCopy={copyText}
                  onHighlight={(parts, color) => void change(notesApi.highlight(id, color, parts))}
                  onRecolor={(x, color) => void change(notesApi.changeHighlight(id, x, color))}
                  onUnhighlight={(x) => void change(notesApi.removeHighlight(id, x))}
                />
              )}
            </>
          )}
        </section>
        {finding && m && hasText && !(together && tab === "minutes") && (
          <FindPanel
            m={m}
            edits={settled}
            initial={initialQuery}
            onSeeking={look}
            onReload={load}
            onClose={() => setFinding(false)}
          />
        )}
        {panel && m && (
          <aside className="side-panel" aria-label={panel[2]}>
            {side === "ask" ? <AskPanel m={m} onSeek={visit} tools={panelHead} /> : panelHead()}
            {side === "marks" && (
              <BookmarksPanel
                m={m}
                kinds={kinds}
                edits={Boolean(edits)}
                focus={fresh}
                onSeek={visit}
                run={change}
              />
            )}
            {side === "comments" && (
              <CommentsPanel m={m} target={target} onTarget={setTarget} onSeek={visit} run={change} />
            )}
            {side === "insights" && (
              <InsightsPanel m={m} tone={tone} edits={Boolean(settled)} onSeek={visit} run={change} />
            )}
          </aside>
        )}
        {!together && (
          <aside className="minutes" aria-label={T("Minutes", "議事録")}>
            {minutes}
          </aside>
        )}
        {wide && side && <Divider />}
        <div className="rail" role="toolbar" aria-orientation="vertical" aria-label={T("Panels", "パネル")}>
          {PANELS().map(([k, icon, label]) => (
            <IconButton
              key={k}
              icon={icon}
              label={label}
              aria-pressed={side === k}
              onClick={() => setSide(side === k ? "minutes" : k)}
            />
          ))}
        </div>
        <Corner />
        {m &&
          m.status !== "uploading" &&
          (m.stored || embed
            ? (!picture || stage) && (
                <Player
                  segments={m.timed === false ? [] : m.segments}
                  summary={m.summary}
                  captionSource={m}
                  key={picture ? "picture" : "sound"}
                  audio={audio}
                  src={m.stored ? `/api/meetings/${id}/audio` : null}
                  embed={embed}
                  stage={picture ? stage : null}
                  videoView={
                    picture ? { hidden: videoHidden, toggle: () => setVideoHidden(!videoHidden) } : undefined
                  }
                  onNoPicture={() => setFlat(true)}
                  duration={m.duration}
                  start={start.current}
                  time={time}
                  onTime={setTime}
                  marks={m.notes.bookmarks}
                  kinds={kinds}
                  onBookmark={edits ? (at, kind) => void bookmark(at, kind) : undefined}
                />
              )
            : m.link &&
              m.status !== "transcribing" && (
                <div className="player elsewhere">
                  <p>
                    {T("This recording stays on its own website.", "この録音は元のウェブサイトにあります。")}
                  </p>
                  <a className="button" href={m.link} target="_blank" rel="noopener noreferrer">
                    <Icon n="link" />
                    {T("Open the original", "元のページを開く")}
                  </a>
                </div>
              ))}
      </div>
    </div>
  );
}

function SpokenPicker({ language, choose }: { language: Language; choose: (value: Language) => void }) {
  const label = T("Transcription language", "文字起こし言語");
  const value =
    language === "auto"
      ? T("Auto-detect", "自動判定")
      : language === "ja+en"
        ? T("JA + EN", "日本語 + 英語")
        : spokenName(language);
  return (
    <Menu
      label={label}
      items={[
        { head: label },
        ...languageChoices().map(([key, text]) => ({
          label: text,
          on: language === key,
          run: () => choose(key),
        })),
        null,
        { label: T("Re-transcribe", "再度文字起こし"), icon: "redo", run: () => choose(language) },
      ]}
    >
      <button type="button" className="spoken-picker" title={label} aria-description={spokenName(language)}>
        <Solar icon={globe} width={17} />
        <span className="sr">{label}, </span>
        <span className="spoken-full">{value}</span>
        <span className="spoken-short">
          {language === "auto" ? T("Auto", "自動") : language.toUpperCase()}
        </span>
        <Solar icon={arrow} width={14} />
      </button>
    </Menu>
  );
}

function Title({ name, onSave }: { name: string; onSave: (t: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const store = async () => {
    const t = draft?.trim();
    if (t && t !== name) await onSave(t);
    setDraft(null);
  };
  if (draft === null)
    return (
      <h1>
        <button type="button" title={T("Rename", "名前を変更")} onClick={() => setDraft(name)}>
          {name}
        </button>
      </h1>
    );
  return (
    <input
      className="title-input"
      aria-label={T("Title", "タイトル")}
      autoFocus
      maxLength={200}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void store()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

function failureHint(error: string): string {
  const lower = error.toLowerCase();
  if (/429|quota|allowance|neuron|rate.?limit|billing/.test(lower))
    return T(
      "The configured AI provider hit a quota or rate limit. Check billing or switch providers in AI settings.",
      "設定中の AI プロバイダーが上限に達しました。課金状況を確認するか、AI 設定でプロバイダーを切り替えてください。",
    );
  if (/401|403|unauthor|api.?key|forbidden/.test(lower))
    return T(
      "The provider rejected the credentials. Verify the API key in AI settings.",
      "プロバイダー認証に失敗しました。AI 設定で API キーを確認してください。",
    );
  return "";
}

function PipelineBar({
  status,
  summaries,
  notify,
  onNotify,
}: {
  status: Meeting["status"];
  summaries: boolean;
  notify: boolean;
  onNotify: () => void;
}) {
  const steps = [
    { id: "uploading", label: T("Upload", "アップロード") },
    { id: "transcribing", label: T("Transcribe", "文字起こし") },
    ...(summaries ? [{ id: "summarizing", label: T("Minutes", "議事録") }] : []),
  ];
  const current = Math.max(
    0,
    steps.findIndex((s) => s.id === status),
  );
  const canNotify = typeof Notification !== "undefined" && Notification.permission !== "denied";
  return (
    <div className="pipeline" role="status" aria-label={T("Processing progress", "処理状況")}>
      <ol>
        {steps.map((step, i) => {
          const state = i < current ? "done" : i === current ? "active" : "todo";
          return (
            <li key={step.id} className={state}>
              {state === "done" ? (
                <Icon n="check" size={14} />
              ) : state === "active" ? (
                <span className="spin" aria-hidden="true" />
              ) : (
                <span className="dot" aria-hidden="true" />
              )}
              <span>{step.label}</span>
            </li>
          );
        })}
      </ol>
      {canNotify && status !== "uploading" && (
        <button
          type="button"
          className={`button small ${notify ? "primary" : ""}`}
          aria-pressed={notify}
          onClick={onNotify}
        >
          {notify ? T("Will notify when ready", "完了時に通知") : T("Notify when ready", "完了したら通知")}
        </button>
      )}
    </div>
  );
}

function StuckUploadNotice({
  m,
  rescued,
  edits,
  onResume,
  onDelete,
}: {
  m: Meeting;
  rescued: import("./recorder").Saved[];
  edits: boolean;
  onResume: (saved: import("./recorder").Saved) => Promise<void>;
  onDelete: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const match =
    rescued.find((r) => (r.name && r.name === m.name) || Math.abs(r.startedAt - m.createdAt) < 10 * 60_000) ??
    rescued[0];
  return (
    <div className="notice">
      <Icon n="cloud" />
      <p>
        {match
          ? T(
              "This upload did not finish, and an unsaved local recording was found on this device.",
              "アップロードが完了していません。この端末に未送信のローカル録音が見つかりました。",
            )
          : T(
              "This recording has not finished uploading. If it is not uploading in another tab, delete it and try again.",
              "この録音のアップロードは完了していません。別のタブでアップロード中でなければ、削除してやり直してください。",
            )}
      </p>
      <div className="notice-actions">
        {match && (
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onResume(match);
              } finally {
                setBusy(false);
              }
            }}
          >
            {T("Resume local recording", "ローカル録音をアップロード")}
          </button>
        )}
        {edits && (
          <button type="button" className="button" disabled={busy} onClick={onDelete}>
            {T("Delete", "削除")}
          </button>
        )}
      </div>
    </div>
  );
}

function AgainDialog({
  language,
  hasText,
  namedSpeakers,
  onRun,
}: {
  language: Language;
  hasText: boolean;
  namedSpeakers: number;
  onRun: (l: Language) => void;
}) {
  const { show } = useApp(),
    [choice, setChoice] = useState(language);
  return (
    <Dialog
      title={T("Re-transcribe", "再度文字起こし")}
      onClose={() => show(null)}
      onSubmit={() => {
        show(null);
        onRun(choice);
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary">{T("Transcribe", "文字起こしを開始")}</button>
        </>
      }
    >
      <label className="field transcript-language">
        <span>{T("Spoken language", "話されている言語")}</span>
        <Select value={choice} options={languageChoices()} onChange={setChoice} />
      </label>
      {namedSpeakers > 0 && (
        <p className="problem">
          {T(
            `This meeting has ${namedSpeakers} renamed ${namedSpeakers === 1 ? "speaker" : "speakers"}. Re-transcribing clears speaker links, so they will need to be linked again.`,
            `この記録には名前を付けた話者が${namedSpeakers}人います。再度文字起こしすると話者の紐づけが消えるため、やり直す必要があります。`,
          )}
        </p>
      )}
      {hasText && (
        <p className="hint">
          {T(
            "This replaces the transcript, all saved summary languages and all translations. Highlights stay where the same words are found again.",
            "修正した内容を含む現在の文字起こし、全言語の議事録、翻訳を置き換えます。ハイライトは、同じ言葉が見つかった箇所にのみ残ります。",
          )}
        </p>
      )}
    </Dialog>
  );
}
