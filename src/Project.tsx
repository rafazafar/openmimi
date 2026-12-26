import { speechCapabilities } from "../shared/speech";
import { useEffect, useState } from "react";
import type { Knowledge } from "../shared/knowledge";
import { knowledgeApi } from "./api/knowledge";
import { ProjectReferences } from "./ProjectReferences";
import {
  areWords,
  projectWords,
  distinct,
  MAX_BRIEF,
  MAX_PROJECT_WORDS,
  type Project,
} from "../shared/projects";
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
    [data, setData] = useState<Knowledge>(),
    [loadError, setLoadError] = useState(""),
    [refresh, setRefresh] = useState(0),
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
  useEffect(() => {
    let stale = false;
    knowledgeApi.get(id).then(
      (next) => {
        if (!stale) {
          setData(next);
          setLoadError("");
        }
      },
      (e) => {
        if (!stale) setLoadError(message(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [id, refresh]);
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
    edits = level === 2,
    names = projectWords(
      words,
      (data?.entries ?? []).filter(
        (e) =>
          !e.dismissed && !e.pending && e.status === "open" && (e.kind === "person" || e.kind === "term"),
      ),
    );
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
    <div className="project-info">
      <form
        id="project-description"
        onSubmit={(e) => {
          e.preventDefault();
          if (edits && !busy && dirty && areWords(words)) void save();
        }}
      >
        <label className="field">
          <span>{T("Project brief", "プロジェクトの概要")}</span>
          <textarea
            rows={3}
            maxLength={MAX_BRIEF}
            readOnly={!edits || busy}
            value={draft.brief}
            onChange={(e) => change({ brief: e.target.value })}
            placeholder={T(
              "What is this project about? Describe its goals and scope.",
              "プロジェクトの目的と対象範囲を入力してください。",
            )}
          />
          {edits && dirty && (
            <small className="count">
              {draft.brief.length} / {MAX_BRIEF}
            </small>
          )}
        </label>
      </form>
      <p className="hint">
        {T(
          "People and terms sync with Knowledge. The AI uses them for minutes and answers. Shared minutes may include this information.",
          "関係者と用語はナレッジと同期します。AI が議事録や回答に使用し、共有する議事録にも含まれることがあります。",
        )}
      </p>
      {data && <ProjectReferences id={id} data={data} setData={setData} editable={edits} />}
      {loadError && (
        <p role="alert" className="problem">
          {loadError}{" "}
          <button className="link" onClick={() => setRefresh((v) => v + 1)}>
            {T("Retry", "再試行")}
          </button>
        </p>
      )}
      {!data && !loadError && (
        <div className="skeleton lines" role="status" aria-label={T("Loading", "読み込み中")}>
          <i />
          <i />
        </div>
      )}
      {(edits || words.length > 0) && (
        <details className="project-spellings">
          <summary>
            {T("Additional spellings", "その他の表記")}
            {words.length > 0 && ` (${words.length})`}
          </summary>
          <p className="hint">
            {T(
              "Previous lists are kept here. Add extra spellings in bulk. Names and terms above are included automatically.",
              "以前の一覧はここに保存されています。その他の表記を一括で追加できます。上記の名前と用語は自動的に含まれます。",
            )}
          </p>
          <label className="field">
            <span>{T("Additional spellings, one per line", "その他の表記（1行に1つ）")}</span>
            <textarea
              form="project-description"
              rows={4}
              readOnly={!edits || busy}
              value={draft.words}
              onChange={(e) => change({ words: e.target.value })}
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
              <small className="count">{N(words.length, "term", "terms", "語")}</small>
            )}
          </label>
        </details>
      )}
      {speechCapabilities[session.speech].vocabulary && (
        <p className="hint">
          {T(
            `Transcription uses up to ${MAX_PROJECT_WORDS} project spellings when you choose the project before recording or uploading.`,
            `録音やアップロードの前にプロジェクトを選ぶと、文字起こしに最大${MAX_PROJECT_WORDS}件の表記を使用します。`,
          )}
          {speechCapabilities[session.speech].vocabularySurcharge &&
            names.length > 0 &&
            names.length + shared > MANY_WORDS &&
            T(
              ` With My Vocabulary, more than ${MANY_WORDS} words. ElevenLabs then bills every recording in this project as at least 20 seconds.`,
              `用語集と合わせて${MANY_WORDS}語を超えるため、ElevenLabs ではこのプロジェクトの録音1件につき最低20秒分が課金されます。`,
            )}
        </p>
      )}
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {edits ? (
        (dirty || problem) && (
          <div className="row project-save">
            <button
              type="submit"
              form="project-description"
              className="button primary"
              disabled={!dirty || busy || !areWords(words)}
            >
              {T("Save", "保存")}
            </button>
            <button type="button" className="button" disabled={busy} onClick={reset}>
              {T("Discard changes", "変更を破棄")}
            </button>
          </div>
        )
      ) : (
        <p className="hint">
          {T("You can view this project but not change it.", "このプロジェクトは閲覧のみ可能です。")}
        </p>
      )}
    </div>
  );
}
