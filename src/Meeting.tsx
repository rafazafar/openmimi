import { Loading } from "./AsyncState";
import { useCallback, useMemo, useState } from "react";
import { Icon as Solar } from "@iconify/react/offline";
import targetIcon from "@iconify-icons/solar/target-linear";
import { saveVersion } from "../shared/summaryVersions";
import type { Bookmark } from "../shared/notes";
import { clock, speakerIds } from "../shared/transcript";
import { ENGINES } from "../shared/accounts";
import type { Language } from "../shared/meetings";
import { meetingsApi } from "./api/meetings";
import { notesApi } from "./api/notes";
import { Divider } from "./Divider";
import { FindPanel } from "./Find";
import { MinutesPane } from "./minutes";
import { type Target, useKinds } from "./Notes";
import { Player } from "./Player";
import { RecordingVideo } from "./RecordingVideo";
import { MicrophoneSetup } from "./MicrophoneSetup";
import { spokenName, T, usePrefs } from "./prefs";
import { Corner } from "./Shell";
import { useApp } from "./store";
import { type Seeking, Transcript } from "./Transcript";
import { Empty, go, Icon, Tabs } from "./ui";
import { useMeeting } from "./meeting/useMeeting";
import { useMeetingPlayback } from "./meeting/useMeetingPlayback";
import { type Side, MeetingPanels, PanelRail } from "./meeting/MeetingPanels";
import { useSpeakerSuggestions } from "./meeting/useSpeakerSuggestions";
import { AgainDialog, SpokenPicker } from "./meeting/TranscriptionControls";
import { MeetingHeader } from "./meeting/MeetingHeader";
import { MeetingStatus } from "./meeting/MeetingStatus";

export function MeetingPage({ id }: { id: string }) {
  const { show, say, session } = useApp();
  const { lang } = usePrefs();
  const meeting = useMeeting(id);
  const {
    m,
    setM,
    change,
    tab,
    setTab,
    hasText,
    edits,
    settled,
    working,
    kept,
    canTranscribe,
    translation,
    choose,
    problem,
    load,
  } = meeting;
  const {
    audio,
    start,
    time,
    setTime,
    following,
    setFollowing,
    jump,
    setJump,
    embed,
    stage,
    setStage,
    setFlat,
    videoHidden,
    setVideoHidden,
    picture,
    compactTools,
    wide,
    seek,
    current,
  } = useMeetingPlayback(m);
  const [side, setSide] = useState<Side>("minutes");
  const initialQuery = (new URLSearchParams(location.search).get("q") ?? "").trim();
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
  const speakers = useMemo(() => speakerIds(m?.segments ?? []), [m?.segments]);
  const speakerSuggestions = useSpeakerSuggestions(meeting.rootProjectId);
  const edit = useCallback(
    (idx: number, c: { text: string; speaker: string }) => change(meetingsApi.editSegment(id, idx, c)),
    [change, id],
  );
  const rename = useCallback(
    (speaker: string, name: string, personId?: string | null) =>
      change(meetingsApi.nameSpeaker(id, speaker, name, personId)),
    [change, id],
  );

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
  const find = (open: boolean) => {
    if (open) {
      setTab("transcript");
      if (!wide) setSide("minutes");
    }
    setFinding(open);
  };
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
  const together = !beside || !wide;
  return (
    <div className={`meeting ${side ? "" : "no-side"}${picture ? " with-video" : ""}`}>
      <MeetingHeader
        meeting={meeting}
        side={side}
        setSide={setSide}
        wide={wide}
        compactTools={compactTools}
        finding={finding}
        onFind={find}
        again={again}
      />
      <MicrophoneSetup />

      <MeetingStatus meeting={meeting} />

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
            !problem && <Loading lines={5} />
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
        <MeetingPanels
          meeting={meeting}
          side={side}
          setSide={setSide}
          visit={visit}
          kinds={kinds}
          target={target}
          setTarget={setTarget}
          fresh={fresh}
          speakers={speakers}
        />
        {!together && (
          <aside className="minutes" aria-label={T("Minutes", "議事録")}>
            {minutes}
          </aside>
        )}
        {wide && side && <Divider />}
        <PanelRail side={side} setSide={setSide} />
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
