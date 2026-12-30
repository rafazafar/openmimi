import { Editor } from "./Editor";
import { type RefObject, useEffect, useRef, useState } from "react";
import { WRITTEN, type Written } from "../../shared/languages";
import { allVersions } from "../../shared/summaryVersions";
import type { Summary } from "../../shared/minutes";
import { BUILT_IN } from "../../shared/templates";
import { lineOf } from "../../shared/notes";
import { clock, exportMeeting, exportMinutes } from "../../shared/transcript";
import type { Meeting } from "../../shared/meetings";
import { minutesApi } from "../api/minutes";
import { reportsApi } from "../api/reports";
import { ApiError } from "../api/transport";
import { Confirm } from "../Confirm";
import { MindMap } from "../MindMap";
import { message, T, TT, words } from "../prefs";
import { useApp } from "../store";
import { useTemplates } from "../Templates";
import { Dialog, go, Icon, IconButton, Menu, type MenuItem, Select } from "../ui";

export const writtenChoices = () =>
  [
    ["", T("Follow transcript", "文字起こしに合わせる")],
    ...(Object.keys(WRITTEN) as Written[]).map((k) => [k, WRITTEN[k][1]] as const),
  ] as (readonly [string, string])[];

type Saved = { language: string; summary: Summary; rev: number };
type Props = {
  choose: (key: string) => void;
  current: number | undefined;
  m: Meeting;
  edits: boolean;
  onSeek: (t: number) => void;
  onSaved: (s: Saved) => void;
  onReload: () => void;
  run: (job: Promise<unknown>) => Promise<boolean>;
};

export function MinutesPane({ m, current, choose, edits, onSeek, onSaved, onReload, run }: Props) {
  const { session, show, say } = useApp(),
    { custom, favorites } = useTemplates(),
    [view, setView] = useState<"summary" | "map">("summary"),
    [editing, setEditing] = useState<{ at: number | null } | null>(null);
  const ready = m.status === "ready",
    hasText = m.segments.length > 0,
    can = session.summaries && edits && ready && hasText,
    s = m.summary;
  const language = m.minutesLanguage ?? "",
    versions = allVersions(m);
  const label = (key: string) => WRITTEN[key as Written]?.[1] ?? T("Original", "原文");
  const saved = Object.keys(versions).sort();
  const rev = useRef(m.rev);
  rev.current = Math.max(rev.current, m.rev);
  useEffect(() => {
    if (!ready) setEditing(null);
  }, [ready]);

  /** Saves one version at a time, each on top of the one before. */
  const queue = useRef<Promise<unknown>>(Promise.resolve()),
    newest = useRef(new Map<string, Summary>());
  /** `base` is the version the change was made to, which for an open editor is not always the newest one loaded. */
  const store = (summary: Summary, base: RefObject<number>): Promise<boolean | "outdated"> => {
    newest.current.set(language, summary);
    const job = queue.current.then(async () => {
      const r = await minutesApi.saveMinutes(m.id, summary, base.current, m.minutesLanguage);
      base.current = r.rev;
      rev.current = Math.max(rev.current, r.rev);
      onSaved({ language, summary, rev: r.rev });
      return true;
    });
    queue.current = job.catch(() => undefined);
    return job.catch((e) => {
      if (e instanceof ApiError && e.status === 409) {
        say(
          T(
            "The minutes were changed elsewhere, so your last edit was not saved. This is the latest version.",
            "議事録が別の場所で変更されたため、最後の編集は保存されませんでした。最新の内容を表示しています。",
          ),
          true,
        );
        setEditing(null);
        onReload();
        return "outdated";
      }
      say(message(e), true, {
        label: T("Try again", "再試行"),
        run: () => void store(newest.current.get(language) ?? summary, base),
      });
      return false;
    });
  };
  const generate = (how: { template?: string | null; language?: string | null } = {}) => {
    const target = how.language === undefined ? language : (how.language ?? "");
    if (how.language !== undefined && versions[target]) {
      choose(target);
      return;
    }
    const go = async () => {
      await queue.current;
      const ok = await run(
        minutesApi.summarize(m.id, { language: m.minutesLanguage, template: m.template, ...how }),
      );
      if (ok) choose(target);
    };
    if (versions[target]?.edited)
      show(
        <Confirm
          title={T("Regenerate the minutes?", "議事録を再生成しますか？")}
          action={T("Regenerate", "再生成")}
          onYes={() => void go()}
        >
          {T(
            "Your edits to the current minutes will be replaced.",
            "編集した内容は、新しい議事録に置き換えられます。",
          )}
        </Confirm>,
      );
    else void go();
  };
  const name = (id: string) =>
    custom.find((t) => t.id === id)?.name ??
    (() => {
      const b = BUILT_IN.find((t) => t.id === id);
      return b && TT(b.name);
    })();
  const pick = (id: string): MenuItem => ({
    label: name(id) ?? id,
    on: m.template === id,
    run: () => generate({ template: id }),
  });
  const stars = favorites.filter((id) => name(id)),
    rest = custom.filter((t) => !stars.includes(t.id)),
    basics = BUILT_IN.filter((t) => !stars.includes(t.id));
  const copyMinutes = () => {
    const text = s ? exportMinutes(m, location.origin) : exportMeeting(m, "md", words());
    void navigator.clipboard.writeText(text).then(
      () => {
        reportsApi.exported(m.id, "copy");
        say(
          s
            ? T("Minutes copied.", "議事録をコピーしました。")
            : T("Transcript and minutes copied.", "文字起こしと議事録をコピーしました。"),
        );
      },
      () => say(T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"), true),
    );
  };
  const copyAll = () =>
    void navigator.clipboard.writeText(exportMeeting(m, "md", words())).then(
      () => {
        reportsApi.exported(m.id, "copy");
        say(T("Transcript and minutes copied.", "文字起こしと議事録をコピーしました。"));
      },
      () => say(T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"), true),
    );
  const tick = (section: number, block: number) => {
    const summary = {
      ...s!,
      sections: s!.sections.map((x, i) =>
        i !== section
          ? x
          : { ...x, blocks: x.blocks.map((b, j) => (j === block ? { ...b, done: !b.done } : b)) },
      ),
    };
    onSaved({ language, summary, rev: rev.current });
    void store(summary, rev).then((ok) => {
      if (ok !== true) onReload();
    });
  };

  return (
    <>
      <div className="minutes-bar">
        <div className="segmented" role="group" aria-label={T("View", "表示")}>
          <button type="button" aria-pressed={view === "summary"} onClick={() => setView("summary")}>
            {T("Summary", "要約")}
          </button>
          <button
            type="button"
            aria-pressed={view === "map"}
            disabled={!s}
            onClick={() => {
              setEditing(null);
              setView("map");
            }}
          >
            {T("Mind map", "マインドマップ")}
          </button>
        </div>
        {!editing && saved.length > 0 && (
          <div className="saved-languages" role="group" aria-label={T("Saved summaries", "保存済みの要約")}>
            {saved.length <= 2 && saved.map((key) => label(key)).join("").length <= 16 ? (
              saved.map((key) => (
                <button type="button" key={key} aria-pressed={language === key} onClick={() => choose(key)}>
                  {label(key)}
                </button>
              ))
            ) : (
              <select
                aria-label={T("Summary language", "要約の言語")}
                value={language}
                onChange={(e) => choose(e.target.value)}
              >
                {saved.map((key) => (
                  <option key={key} value={key}>
                    {label(key)}
                  </option>
                ))}
              </select>
            )}
            {can && saved.length < writtenChoices().length && (
              <IconButton
                icon="plus"
                size={14}
                label={T("Add summary language", "要約の言語を追加")}
                onClick={() =>
                  show(<LanguageDialog saved={saved} onRun={(l) => generate({ language: l })} />)
                }
              />
            )}
          </div>
        )}
        {can && !editing && (
          <Menu
            label={T("Template", "テンプレート")}
            align="start"
            items={[
              { head: T("Generate with a template", "テンプレートを選んで生成") },
              { label: T("Auto", "自動"), on: m.template === null, run: () => generate({ template: null }) },
              stars.length > 0 && { head: T("Favorites", "お気に入り") },
              ...stars.map(pick),
              rest.length > 0 && { head: T("Custom templates", "カスタムテンプレート") },
              ...rest.map((t) => pick(t.id)),
              { head: T("Default templates", "標準テンプレート") },
              ...basics.map((t) => pick(t.id)),
              null,
              {
                label: T("Template library", "テンプレートライブラリ"),
                icon: "template",
                run: () => go("/settings/templates"),
              },
            ]}
          >
            <button type="button" className="template" title={T("Template", "テンプレート")}>
              <Icon n="spark" />
              <span>{(m.template && name(m.template)) || T("Auto", "自動")}</span>
              <Icon n="down" size={12} />
            </button>
          </Menu>
        )}
        <span className="grow" />
        {editing ? (
          <button type="button" className="button primary small" onClick={() => setEditing(null)}>
            {T("Done", "完了")}
          </button>
        ) : (
          <>
            {s && edits && ready && view === "summary" && (
              <IconButton
                icon="edit"
                label={T("Edit minutes", "議事録を編集")}
                onClick={() => setEditing({ at: null })}
              />
            )}
            {(hasText || s) && (
              <IconButton
                icon="copy"
                label={
                  s
                    ? T("Copy minutes", "議事録をコピー")
                    : T("Copy transcript and minutes", "文字起こしと議事録をコピー")
                }
                onClick={copyMinutes}
              />
            )}
            {(can || (s && hasText)) && (
              <Menu
                label={T("More for the minutes", "議事録のメニュー")}
                items={[
                  s &&
                    hasText && {
                      label: T("Copy transcript and minutes", "文字起こしと議事録をコピー"),
                      icon: "copy",
                      run: copyAll,
                    },
                  can && s && hasText && null,
                  can && {
                    label: s ? T("Regenerate", "再生成") : T("Generate minutes", "議事録を生成"),
                    icon: "redo",
                    run: () => generate(),
                  },
                  can &&
                    saved.length < writtenChoices().length && {
                      label: T("Add summary language", "要約の言語を追加"),
                      icon: "globe",
                      hint: m.minutesLanguage
                        ? WRITTEN[m.minutesLanguage as Written]?.[1]
                        : T("Follow transcript", "文字起こしに合わせる"),
                      run: () =>
                        show(<LanguageDialog saved={saved} onRun={(language) => generate({ language })} />),
                    },
                ]}
              >
                <IconButton icon="more" label={T("More for the minutes", "議事録のメニュー")} />
              </Menu>
            )}
          </>
        )}
      </div>
      {view === "map" && s ? (
        <MindMap
          summary={s}
          name={m.name}
          onSaved={() => reportsApi.exported(m.id, "map")}
          onPick={(idx) => {
            const x = lineOf(m.segments, idx);
            if (x && m.timed !== false && (m.stored || m.link)) onSeek(x.start);
          }}
        />
      ) : (
        <div className="minutes-body">
          {m.status === "summarizing" && (
            <p className="hint" role="status">
              <span className="spin" aria-hidden="true" />
              {T("Generating minutes…", "議事録を生成しています…")}
            </p>
          )}
          {s ? (
            editing ? (
              <Editor
                key={m.id}
                start={s}
                at={editing.at}
                rev={rev.current}
                onStore={store}
                onDone={() => setEditing(null)}
              />
            ) : (
              <Reader
                current={current}
                s={s}
                m={m}
                onSeek={onSeek}
                onTick={edits && ready ? tick : undefined}
                onEdit={edits && ready ? (at) => setEditing({ at }) : undefined}
              />
            )
          ) : (
            m.status !== "summarizing" &&
            (!session.summaries ? (
              <p className="hint">
                {T(
                  "An admin can set up minutes in AI settings.",
                  "管理者が AI 設定で議事録の生成を設定できます。",
                )}
              </p>
            ) : can ? (
              <button type="button" className="button primary" onClick={() => generate()}>
                <Icon n="spark" />
                {T("Generate minutes", "議事録を生成")}
              </button>
            ) : (
              <p className="hint">
                {hasText
                  ? T("No minutes have been generated yet.", "議事録はまだ生成されていません。")
                  : T(
                      "The minutes appear here once the transcript is ready.",
                      "文字起こしが完了すると、議事録がここに表示されます。",
                    )}
              </p>
            ))
          )}
        </div>
      )}
    </>
  );
}

export function Reader({
  s,
  m,
  current,
  onSeek,
  onTick,
  onEdit,
}: {
  current?: number | undefined;
  s: Summary;
  m: Pick<Meeting, "segments" | "timed"> & { stored?: boolean; link?: string | null; embed?: unknown };
  onSeek: (t: number) => void;
  onTick?: (section: number, block: number) => void;
  onEdit?: (at: number | null) => void;
}) {
  const at = (idx: number | null) => {
    const x = lineOf(m.segments, idx);
    return (
      x &&
      m.timed !== false &&
      !!(m.stored || m.link || m.embed) && (
        <button
          type="button"
          className="time"
          aria-current={current === x.idx ? "time" : undefined}
          onClick={() => onSeek(x.start)}
          aria-label={T(`Play from ${clock(x.start)}`, `${clock(x.start)} から再生`)}
        >
          <Icon n="play" size={9} />
          {clock(x.start)}
        </button>
      )
    );
  };
  let n = 0;
  return (
    <div className="doc" title={onEdit && T("Double-click to edit", "ダブルクリックで編集")}>
      <h2 onDoubleClick={() => onEdit?.(null)}>{s.title}</h2>
      {s.sections.map((x, i) => {
        const first = x.heading ? n++ : n;
        return (
          <section key={i}>
            {x.heading && <h3 onDoubleClick={() => onEdit?.(first)}>{x.heading}</h3>}
            {x.blocks.map((b, j) => {
              const mine = n++;
              return (
                <div
                  key={j}
                  className={`block ${b.kind} ${b.done ? "done" : ""}`}
                  onDoubleClick={(e) => {
                    if (!(e.target as HTMLElement).closest("button, input")) onEdit?.(mine);
                  }}
                >
                  {b.kind === "todo" && (
                    <input
                      type="checkbox"
                      checked={Boolean(b.done)}
                      disabled={!onTick}
                      aria-label={T("Done", "完了")}
                      onChange={() => onTick?.(i, j)}
                    />
                  )}
                  <p>
                    {b.text} {at(b.segment)}
                  </p>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

function LanguageDialog({ saved, onRun }: { saved: string[]; onRun: (l: string | null) => void }) {
  const choices = writtenChoices().filter(([key]) => !saved.includes(key));
  const { show } = useApp(),
    [choice, setChoice] = useState(choices[0]?.[0] ?? "");
  return (
    <Dialog
      title={T("Minutes language", "議事録の言語")}
      onClose={() => show(null)}
      onSubmit={() => {
        show(null);
        onRun(choice || null);
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary">{T("Generate", "生成")}</button>
        </>
      }
    >
      <label className="field">
        <span>{T("Generate the minutes in", "議事録の言語")}</span>
        <Select value={choice} options={choices} onChange={setChoice} />
      </label>
      <p className="hint">
        {T(
          "This choice applies only to this recording. To set a default, open Settings → Transcription & minutes.",
          "この録音だけに適用します。既定の言語は「設定」→「文字起こしと議事録」で変更できます。",
        )}
      </p>
    </Dialog>
  );
}
