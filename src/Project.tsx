import { speechCapabilities } from "../shared/speech";
import { useEffect, useState } from "react";
import { areWords, distinct, MAX_BRIEF, MAX_PROJECT_WORDS, type Project } from "../shared/projects";
import type { Folder } from "../shared/library";
import { isWord, MANY_WORDS, MAX_WORD } from "../shared/words";
import { libraryApi } from "./api/library";
import { translationApi } from "./api/translation";
import { message, N, T } from "./prefs";
import { useApp } from "./store";

type Draft = { brief: string; words: string; /** The version it was started from. */ rev: number };
/** What was typed and not saved yet, so that looking something up elsewhere in the app does not lose it. */
const drafts = new Map<string, Draft>();
const asDraft = (p: Project): Draft => ({ brief: p.brief, words: p.words.join("\n"), rev: p.rev });

/** People also write lists on one line. */
const split = (text: string) =>
  distinct(
    text
      .split(/[\n,、，\t]/)
      .map((w) => w.trim().replace(/\s+/g, " "))
      .filter(Boolean),
  );

/** What a project tells the AI about itself: a brief, and how its names and terms are written. */
export function ProjectInfo({ project }: { project: Folder }) {
  const { id, level } = project,
    { say, session } = useApp(),
    [saved, setSaved] = useState<Draft | null>(null),
    [draft, setDraft] = useState<Draft | null>(null),
    [problem, setProblem] = useState(""),
    [busy, setBusy] = useState(false),
    [shared, setShared] = useState(0);
  useEffect(() => {
    let stale = false;
    libraryApi.project(id).then(
      (p) => {
        if (!stale) {
          setSaved(asDraft(p));
          setDraft(drafts.get(id) ?? asDraft(p));
        }
      },
      (e) => {
        if (!stale) setProblem(message(e));
      },
    );
    translationApi.words().then(
      (w) => {
        if (!stale) setShared(w.length);
      },
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [id]);
  const dirty = Boolean(draft && saved && (draft.brief !== saved.brief || draft.words !== saved.words));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);
  if (!draft)
    return problem ? (
      <p role="alert" className="problem">
        {problem}
      </p>
    ) : (
      <div className="skeleton lines" role="status" aria-label={T("Loading", "読み込み中")}>
        <i />
        <i />
        <i />
      </div>
    );
  const change = (c: Partial<Draft>) => {
    const d = { ...draft, ...c };
    drafts.set(id, d);
    setDraft(d);
  };
  const words = split(draft.words),
    wrong = words.filter((w) => !isWord(w)),
    edits = level === 2;
  const save = async () => {
    setBusy(true);
    setProblem("");
    try {
      const p: Project = { brief: draft.brief.trim(), words, rev: draft.rev },
        now = asDraft({ ...p, rev: await libraryApi.describe(id, p) });
      drafts.delete(id);
      setSaved(now);
      setDraft(now);
      say(T("Saved. New minutes will use it.", "保存しました。次に生成する議事録から適用されます。"));
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  const reset = () => {
    drafts.delete(id);
    setProblem("");
    libraryApi.project(id).then(
      (p) => {
        setSaved(asDraft(p));
        setDraft(asDraft(p));
      },
      (e) => setProblem(message(e)),
    );
  };
  return (
    <form
      className="project-info"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && areWords(words)) void save();
      }}
    >
      <p className="hint">
        {T(
          "The AI reads this when it generates minutes and answers questions about the project, so that it gets names and terms right.",
          "議事録の生成時やプロジェクトに関する質問への回答時に AI が参照し、名前や用語を正しく表記します。",
        )}{" "}
        {T(
          "Details from here can appear in minutes, which may be shared outside the project.",
          "ここに書いた内容は議事録に含まれることがあり、議事録はプロジェクトの外に共有される場合があります。",
        )}
      </p>
      <label className="field">
        <span>{T("Brief", "概要")}</span>
        <textarea
          rows={7}
          maxLength={MAX_BRIEF}
          readOnly={!edits || busy}
          value={draft.brief}
          onChange={(e) => change({ brief: e.target.value })}
          placeholder={T(
            "What is this project? Who is involved, and in what role? What do its abbreviations mean?",
            "どのようなプロジェクトですか？ 関係者とその役割は？ 略語の意味は？",
          )}
        />
        {edits && (
          <small className="count">
            {draft.brief.length} / {MAX_BRIEF}
          </small>
        )}
      </label>
      <label className="field">
        <span>{T("Names and terms, one per line", "名前と用語（1行に1つ）")}</span>
        <textarea
          rows={5}
          readOnly={!edits || busy}
          value={draft.words}
          onChange={(e) => change({ words: e.target.value })}
          placeholder={T("Kiriyama\nkintone\nSLO", "霧山\nkintone\nSLO")}
        />
        {wrong.length > 0 ? (
          <small className="problem">
            {T(
              `Cannot be used: ${wrong.slice(0, 3).join(", ")}${wrong.length > 3 ? "…" : ""}. The limit is ${MAX_WORD} characters and 5 words, without brackets.`,
              `使用できません：${wrong.slice(0, 3).join("、")}${wrong.length > 3 ? "…" : ""}。${MAX_WORD}文字・5単語以内で、括弧は使えません。`,
            )}
          </small>
        ) : words.length > MAX_PROJECT_WORDS ? (
          <small className="problem">
            {T(
              `A project can have up to ${MAX_PROJECT_WORDS} terms. This list has ${words.length}.`,
              `用語は1プロジェクトにつき${MAX_PROJECT_WORDS}語までです（現在${words.length}語）。`,
            )}
          </small>
        ) : (
          <small className="count">
            {N(words.length, "term", "terms", "語")}
            {speechCapabilities[session.speech].vocabularySurcharge &&
              words.length > 0 &&
              words.length + shared > MANY_WORDS &&
              ` · ${T(`With My Vocabulary, more than ${MANY_WORDS} words. ElevenLabs then bills every recording in this project as at least 20 seconds.`, `用語集と合わせて${MANY_WORDS}語を超えるため、ElevenLabs ではこのプロジェクトの録音1件につき最低20秒分が課金されます。`)}`}
          </small>
        )}
      </label>
      {speechCapabilities[session.speech].vocabulary && (
        <p className="hint">
          {T(
            "Terms also improve the transcript when you choose this project before you record or upload.",
            "録音・アップロードの前にこのプロジェクトを保存先に選ぶと、文字起こしにも用語が反映されます。",
          )}
        </p>
      )}
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {edits ? (
        <div className="row">
          <button className="button primary" disabled={!dirty || busy || !areWords(words)}>
            {T("Save", "保存")}
          </button>
          {(dirty || problem) && (
            <button type="button" className="button" disabled={busy} onClick={reset}>
              {T("Discard changes", "変更を破棄")}
            </button>
          )}
        </div>
      ) : (
        <p className="hint">
          {T("You can view this project but not change it.", "このプロジェクトは閲覧のみ可能です。")}
        </p>
      )}
    </form>
  );
}
