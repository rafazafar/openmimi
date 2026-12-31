import { useState } from "react";
import { acts, type Flow, MAX_RULE_WORDS, type Rule, safeWebhook } from "../../shared/rules";
import type { Language } from "../../shared/meetings";
import { languageChoices } from "../languageChoices";
import { T } from "../prefs";
import { useApp } from "../store";
import { Dialog, Icon, IconButton, Menu, Off, Select } from "../ui";
import { RulePlace } from "./RulePlace";
import { type Save, type Act, ACTS, does, actName, ACT_ICON } from "./rules";
import { ActionFields } from "./ActionFields";

const NEW_FLOW: Flow = {
  kind: "flow",
  words: [],
  media: "any",
  spoken: null,
  folder: null,
  minutes: false,
  template: null,
  minutesLanguage: null,
  translate: null,
  webhook: null,
  inside: null,
};
const splitWords = (text: string) =>
  [
    ...new Set(
      text
        .split(/[,、\n]/)
        .map((w) => w.trim().slice(0, 100))
        .filter(Boolean),
    ),
  ].slice(0, MAX_RULE_WORDS);
type Filter = "words" | "media" | "spoken";
/** The name at the top of the panel, which turns into a field when clicked. */
function NameHead({ name, onChange }: { name: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null),
    done = () => {
      if (draft?.trim()) onChange(draft.trim());
      setDraft(null);
    };
  if (draft === null)
    return (
      <h2 className="name-head">
        <button type="button" title={T("Rename", "名前を変更")} onClick={() => setDraft(name)}>
          <span>{name}</span>
          <Icon n="edit" size={14} />
        </button>
      </h2>
    );
  return (
    <input
      className="name-input"
      aria-label={T("Name", "名前")}
      autoFocus
      maxLength={80}
      value={draft}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          done();
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
}
/** Built like a sentence: what sets it off, then one thing after another. */
export function FlowDialog({ r, onSave }: { r?: Rule<Flow>; onSave: Save }) {
  const { show, session } = useApp(),
    ai = session.summaries,
    translation = session.aiFeatures?.translate ?? ai,
    was = r?.body;
  const [name, setName] = useState(r?.name ?? T("New automation", "新しい自動化")),
    [trigger, setTrigger] = useState<"" | "done" | "inside">(was ? (was.inside ? "inside" : "done") : ""),
    [b, setB] = useState<Flow>(was ?? NEW_FLOW),
    [text, setText] = useState(was?.words.join(", ") ?? "");
  const [filters, setFilters] = useState<Filter[]>([
    ...(was?.words.length ? ["words" as const] : []),
    ...(was && was.media !== "any" ? ["media" as const] : []),
    ...(was?.spoken ? ["spoken" as const] : []),
  ]);
  const [acting, setActing] = useState<Act[]>(
      was ? ACTS.filter((a) => does(was, a)) : [ai ? "minutes" : "folder"],
    ),
    [asking, setAsking] = useState(false),
    [busy, setBusy] = useState(false);
  const set = (x: Partial<Flow>) => setB({ ...b, ...x }),
    inside = trigger === "inside";
  const FILTERS: Record<Filter, string> = {
    words: T("Mentions any of these words", "次のいずれかの言葉を含む"),
    media: T("Type", "種類"),
    spoken: T("Spoken language", "話されている言語"),
  };
  const addFilter = (f: Filter) => {
    setFilters([...filters, f]);
    if (f === "media") set({ media: "audio" });
    if (f === "spoken") set({ spoken: "ja" });
  };
  const dropFilter = (f: Filter) => {
    setFilters(filters.filter((x) => x !== f));
    if (f === "words") setText("");
    if (f === "media") set({ media: "any" });
    if (f === "spoken") set({ spoken: null });
  };
  // Moving on from the folder that sets the rule off could send a record around in circles.
  const usable = (a: Act) =>
      a === "folder" ? !inside : a === "translate" ? translation : a === "webhook" ? true : ai,
    free = ACTS.filter((a) => usable(a) && !acting.includes(a)),
    whyNot = T("Set up this function in AI settings.", "AI 設定でこの機能を設定してください。");
  const swap = (i: number, a: Act) => setActing(acting.map((x, j) => (j === i ? a : x))),
    change = (t: typeof trigger) => {
      setTrigger(t);
      if (t === "inside" && acting.includes("folder")) {
        const rest = acting.filter((x) => x !== "folder");
        setActing(rest.length ? rest : ["minutes"]);
      }
    };
  const has = (a: Act) => acting.includes(a),
    webhookUrl = has("webhook") ? safeWebhook(b.webhook) : null,
    body: Flow = {
      ...b,
      inside: inside ? b.inside : null,
      words: splitWords(text),
      folder: has("folder") ? b.folder : null,
      minutes: has("minutes"),
      template: has("minutes") ? b.template : null,
      minutesLanguage: has("minutes") ? b.minutesLanguage : null,
      translate: has("translate") ? b.translate : null,
      webhook: webhookUrl,
    };
  const ok =
    Boolean(trigger) &&
    !busy &&
    (!inside || Boolean(b.inside)) &&
    acting.length > 0 &&
    acts(body) &&
    acting.every((a) => does(body, a)) &&
    filters.every((f) => f !== "words" || body.words.length > 0);
  const store = async (enabled?: boolean) => {
    setBusy(true);
    if (await onSave(name.trim(), body, enabled)) show(null);
    else {
      setAsking(false);
      setBusy(false);
    }
  };
  return (
    <>
      <Dialog
        side
        title={r ? T("Edit automation", "自動化を編集") : T("Create automation", "自動化を作成")}
        head={<NameHead name={name} onChange={setName} />}
        onClose={() => show(null)}
        onSubmit={() => {
          if (!ok) return;
          if (r) void store();
          else setAsking(true);
        }}
        submit={{ label: r ? T("Save", "保存") : T("Create automation", "自動化を作成"), disabled: !ok }}
      >
        <div className="segmented full">
          <Off
            label={T("Workspace", "ワークスペース")}
            why={T(
              "Automations for the whole workspace are not available yet.",
              "ワークスペース全体の自動化はまだ使えません。",
            )}
          >
            {T("Workspace", "ワークスペース")}
          </Off>
          <button type="button" aria-pressed>
            {T("Personal", "個人")}
          </button>
        </div>
        <section className="part">
          <h3>{T("Trigger", "トリガー")}</h3>
          <label className="field">
            <span>{T("Trigger when", "実行するタイミング")}</span>
            <Select<typeof trigger>
              value={trigger}
              options={[
                ...(trigger ? [] : [["", T("Choose a trigger", "トリガーを選択")] as const]),
                ["done", T("Transcription completed", "文字起こしが完了したとき")],
                [
                  "inside",
                  T("New transcript in project or folder", "プロジェクト・フォルダに記録が追加されたとき"),
                ],
              ]}
              onChange={change}
            />
          </label>
          {trigger && (
            <div className="config">
              {inside ? (
                <RulePlace
                  value={b.inside}
                  onChange={(inside) => set({ inside })}
                  hint={T("Folders inside it are not included.", "その中のフォルダは対象に含まれません。")}
                />
              ) : (
                session.accounts && (
                  <label className="field">
                    <span>{T("My access to this record", "この記録に対する自分の権限")}</span>
                    <Select
                      value="creator"
                      disabled
                      options={[["creator", T("Creator", "作成者")]]}
                      onChange={() => undefined}
                    />
                  </label>
                )
              )}
              {filters.map((f) => (
                <div key={f} className="field filter">
                  <span id={`filter-${f}`}>{FILTERS[f]}</span>
                  <div>
                    {f === "words" ? (
                      <input
                        aria-labelledby="filter-words"
                        autoFocus={!was}
                        value={text}
                        maxLength={1000}
                        placeholder={T("Separate several with commas", "複数の場合はカンマで区切ります")}
                        onChange={(e) => setText(e.target.value)}
                      />
                    ) : f === "media" ? (
                      <Select<Flow["media"]>
                        aria-label={FILTERS.media}
                        value={b.media}
                        options={[
                          ["audio", T("Audio", "音声")],
                          ["video", T("Video", "動画")],
                        ]}
                        onChange={(media) => set({ media })}
                      />
                    ) : (
                      <Select<Language>
                        aria-label={FILTERS.spoken}
                        value={b.spoken ?? "ja"}
                        options={languageChoices()}
                        onChange={(spoken) => set({ spoken })}
                      />
                    )}
                    <IconButton
                      icon="x"
                      size={14}
                      label={T(`Remove “${FILTERS[f]}”`, `「${FILTERS[f]}」を外す`)}
                      onClick={() => dropFilter(f)}
                    />
                  </div>
                </div>
              ))}
              {filters.length < 3 && (
                <Menu
                  label={T("Add a condition", "条件を追加")}
                  align="start"
                  items={(Object.keys(FILTERS) as Filter[])
                    .filter((f) => !filters.includes(f))
                    .map((f) => ({ label: FILTERS[f], run: () => addFilter(f) }))}
                >
                  <button type="button" className="link add">
                    <Icon n="plus" size={14} />
                    {T("Add a condition", "条件を追加")}
                  </button>
                </Menu>
              )}
            </div>
          )}
        </section>
        {!trigger ? (
          <p className="stop-here">
            <span>{T("Set the trigger to continue", "続けるにはトリガーを選択してください")}</span>
          </p>
        ) : (
          <>
            {acting.map((a, i) => (
              <section key={a} className="part">
                <header>
                  <h3>{T(`Action ${i + 1}`, `アクション ${i + 1}`)}</h3>
                  {acting.length > 1 && (
                    <IconButton
                      icon="trash"
                      size={16}
                      label={T(`Remove action ${i + 1}`, `アクション ${i + 1} を削除`)}
                      onClick={() => setActing(acting.filter((x) => x !== a))}
                    />
                  )}
                </header>
                <label className="field">
                  <span>{T("Action type", "アクションの種類")}</span>
                  <Select<Act>
                    value={a}
                    options={ACTS.filter((x) => x === a || free.includes(x)).map(
                      (x) => [x, actName(x)] as const,
                    )}
                    onChange={(x) => swap(i, x)}
                  />
                </label>
                <ActionFields a={a} b={b} set={set} inside={inside} />
              </section>
            ))}
            {!ai && !translation && (
              <p className="hint part">
                {T(
                  "An admin can set up minutes and translation in AI settings.",
                  "管理者が AI 設定で議事録と翻訳を設定できます。",
                )}
              </p>
            )}
            {free.length > 0 && (
              <div className="part">
                <Menu
                  label={T("Add subsequent action", "次のアクションを追加")}
                  align="start"
                  items={ACTS.filter((a) => !acting.includes(a) && !(inside && a === "folder")).map((a) => ({
                    label: actName(a),
                    icon: ACT_ICON[a],
                    why: whyNot,
                    run: usable(a) ? () => setActing([...acting, a]) : undefined,
                  }))}
                >
                  <button type="button" className="link add">
                    <Icon n="plus" size={14} />
                    {T("Add subsequent action", "次のアクションを追加")}
                  </button>
                </Menu>
              </div>
            )}
          </>
        )}
      </Dialog>
      {asking && (
        <Dialog
          title={T("Activate this automation?", "この自動化を有効にしますか？")}
          onClose={() => {
            if (!busy) setAsking(false);
          }}
          onSubmit={() => void store(true)}
          actions={
            <>
              <button type="button" className="button" disabled={busy} onClick={() => void store(false)}>
                {T("Save only", "保存のみ")}
              </button>
              <button className="button primary" disabled={busy}>
                {T("Save and activate", "保存して有効にする")}
              </button>
            </>
          }
        >
          <p>
            {T(
              "Once active, it runs by itself on every matching record from now on.",
              "有効にすると、今後条件に合うすべての記録に自動で実行されます。",
            )}
          </p>
        </Dialog>
      )}
    </>
  );
}
