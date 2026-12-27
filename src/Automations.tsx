import { Fragment, useEffect, useState } from "react";
import { type Written, WRITTEN } from "../shared/languages";
import {
  acts,
  type Flow,
  MAX_RULE_WORDS,
  MAX_WEBHOOK_URL,
  type Rule,
  safeWebhook,
  type Sweep,
  SWEEP_DAYS,
} from "../shared/rules";
import { BUILT_IN } from "../shared/templates";
import { type Folder, folderPath } from "../shared/library";
import { type Language } from "../shared/meetings";
import { rulesApi } from "./api/rules";
import { Confirm } from "./Confirm";
import { writtenChoices } from "./minutes";
import { inOrder, languageChoices } from "./New";
import { message, N, spokenName, T, TT, when } from "./prefs";
import { Toggle } from "./SettingsControls";
import { useApp } from "./store";
import { useTemplates } from "./Templates";
import { Dialog, Empty, Icon, IconButton, type IconName, Menu, Off, Select, Tabs } from "./ui";

const span = (days: number) =>
  days === 365 ? T("1 year", "1年") : days === 730 ? T("2 years", "2年") : T(`${days} days`, `${days}日`);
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
const NEW_SWEEP: Sweep = { kind: "sweep", what: "records", days: 90, folder: null };
/** 英語 rather than English, inside a Japanese sentence. */
const inJapanese = (l: Written) => new Intl.DisplayNames("ja", { type: "language" }).of(l) ?? WRITTEN[l][1];
const splitWords = (text: string) =>
  [
    ...new Set(
      text
        .split(/[,、\n]/)
        .map((w) => w.trim().slice(0, 100))
        .filter(Boolean),
    ),
  ].slice(0, MAX_RULE_WORDS);

type Act = "minutes" | "folder" | "translate" | "webhook";
const ACTS: Act[] = ["minutes", "folder", "translate", "webhook"],
  ACT_ICON = {
    minutes: "spark",
    folder: "folderMove",
    translate: "translate",
    webhook: "send",
  } as const satisfies Record<Act, IconName>;
const does = (b: Flow, a: Act) => (a === "minutes" ? b.minutes : Boolean(b[a]));
const actName = (a: Act) =>
  ({
    minutes: T("Generate minutes", "議事録を生成"),
    folder: T("Move to project or folder", "プロジェクト・フォルダに移動"),
    translate: T("Translate transcript", "文字起こしを翻訳"),
    webhook: T("Send recap to webhook", "Webhook に要約を送信"),
  })[a];
/** What sets a rule off, then what it does. */
const signs = (b: Flow | Sweep): IconName[] =>
  b.kind === "sweep"
    ? ["clock", "trash"]
    : [b.inside ? "folder" : "text", ...ACTS.filter((a) => does(b, a)).map((a) => ACT_ICON[a])];

/** What a rule does, in one or two sentences. */
function useDescribe() {
  const { folders } = useApp(),
    { custom } = useTemplates();
  const place = (id: string) => folders?.find((f) => f.id === id)?.name,
    lost = (r: Rule) => {
      const id = r.body.kind === "flow" && r.body.inside ? r.body.inside : r.body.folder;
      return Boolean(folders && id && !place(id));
    };
  const say = ({ body: b }: Rule): string => {
    if (b.kind === "sweep")
      return b.what === "trash"
        ? T(
            `Deletes records for good after ${span(b.days)} in the trash.`,
            `ゴミ箱に入れてから${span(b.days)}経った記録を完全に削除します。`,
          )
        : b.folder
          ? T(
              `Moves records in “${place(b.folder) ?? "?"}” to the trash after ${span(b.days)}.`,
              `「${place(b.folder) ?? "?"}」内の記録を${span(b.days)}後にゴミ箱に移動します。`,
            )
          : T(
              `Moves records to the trash after ${span(b.days)}.`,
              `記録を${span(b.days)}後にゴミ箱に移動します。`,
            );
    const quoted =
      b.words
        .slice(0, 3)
        .map((w) => T(`“${w}”`, `「${w}」`))
        .join(T(" or ", "または")) + (b.words.length > 3 ? "…" : "");
    const when = [
      b.words.length > 0 && T(`mentions ${quoted}`, `${quoted}を含む`),
      b.media !== "any" && (b.media === "video" ? T("is a video", "動画") : T("is audio", "音声")),
      b.spoken && T(`is in ${spokenName(b.spoken)}`, `言語が${spokenName(b.spoken)}`),
    ].filter(Boolean);
    const template =
      b.template &&
      (BUILT_IN.find((t) => t.id === b.template)
        ? TT(BUILT_IN.find((t) => t.id === b.template)!.name)
        : (custom.find((t) => t.id === b.template)?.name ??
          T("a deleted template", "削除済みのテンプレート")));
    const minutes =
      b.minutes &&
      [
        T("generate minutes", "議事録を生成"),
        template && T(`with the template ${template}`, `（テンプレート「${template}」）`),
        b.minutesLanguage && T(`in ${WRITTEN[b.minutesLanguage][0]}`, `（${inJapanese(b.minutesLanguage)}）`),
      ]
        .filter(Boolean)
        .join(T(" ", ""));
    const then = [
      minutes,
      b.folder && T(`move to “${place(b.folder) ?? "?"}”`, `「${place(b.folder) ?? "?"}」に移動`),
      b.translate && T(`translate to ${WRITTEN[b.translate][0]}`, `${inJapanese(b.translate)}に翻訳`),
      b.webhook &&
        T(`send recap to ${new URL(b.webhook).hostname}`, `${new URL(b.webhook).hostname} の Webhook に送信`),
    ].filter(Boolean);
    const into = b.inside && (place(b.inside) ?? "?"),
      start = into
        ? T(`When a record arrives in “${into}”`, `「${into}」に記録が追加されたとき`)
        : T("When transcription is completed", "文字起こしが完了したとき");
    return T(
      `${start}${when.length ? ` and it ${when.join(" and ")}` : ""}: ${then.join(", ")}.`,
      `${start}${when.length ? `（${when.join("、")}）` : ""}：${then.join("、")}`,
    );
  };
  return { say, lost };
}

export function Automations() {
  const { version, show, attempt } = useApp(),
    [tab, setTab] = useState<"flow" | "sweep">("flow"),
    [list, setList] = useState<Rule[] | null>(null),
    [problem, setProblem] = useState(""),
    { say, lost } = useDescribe();
  useEffect(() => {
    let stale = false;
    rulesApi.rules().then(
      (r) => {
        if (!stale) {
          setList(r);
          setProblem("");
        }
      },
      (e) => {
        if (!stale) setProblem(message(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [version]);
  const shown = list?.filter((r) => r.body.kind === tab) ?? [],
    flows = tab === "flow";
  const edit = (r?: Rule) => {
    const save: Save = (name, body, enabled) =>
      attempt(
        () => (r ? rulesApi.changeRule(r.id, { name, body }) : rulesApi.makeRule(name, body, enabled)),
        T("Rule saved.", "ルールを保存しました。"),
      );
    show(
      flows ? (
        <FlowDialog r={r as Rule<Flow> | undefined} onSave={save} />
      ) : (
        <SweepDialog r={r as Rule<Sweep> | undefined} onSave={save} />
      ),
    );
  };
  const toggle = (r: Rule, enabled: boolean) => {
    // Shown at once. The list is loaded again either way, so a failure puts it back.
    setList((l) => l!.map((x) => (x.id === r.id ? { ...x, enabled } : x)));
    void attempt(() => rulesApi.changeRule(r.id, { enabled })).then((ok) => {
      if (!ok) setList((l) => l!.map((x) => (x.id === r.id ? { ...x, enabled: !enabled } : x)));
    });
  };
  const add = (
    <button type="button" className="button primary" onClick={() => edit()}>
      <Icon n="plus" size={14} />
      {flows ? T("Create automation", "自動化を作成") : T("Create rule", "ルールを作成")}
    </button>
  );
  return (
    <div className="vocabulary rules">
      <Tabs
        value={tab}
        onChange={setTab}
        label={T("Kind of rule", "ルールの種類")}
        options={[
          ["flow", T("Automation rules", "自動化ルール")],
          ["sweep", T("Auto-deletion rules", "自動削除ルール")],
        ]}
      />
      <div className="library-bar">
        <p className="hint">
          {flows
            ? T(
                "Automations sort, translate and prepare records for you, as soon as they are transcribed or moved into a project or folder.",
                "文字起こしの完了時やプロジェクト・フォルダへの移動時に、記録を自動で整理・翻訳・準備します。",
              )
            : T(
                "Clear out old records once a day. Rules apply to the records you created. Starred records are never moved to the trash.",
                "古い記録を1日1回整理します。自分が作成した記録に適用されます。スター付きの記録がゴミ箱に移動されることはありません。",
              )}
        </p>
        {shown.length > 0 && add}
      </div>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {flows && shown.length > 0 && <h2>{T("Personal automation", "個人の自動化")}</h2>}
      {list &&
        (shown.length ? (
          <table>
            <thead>
              <tr>
                <th className="signs">
                  <span className="sr">{T("Kind", "種類")}</span>
                </th>
                <th>{flows ? T("Automation", "自動化") : T("Rule", "ルール")}</th>
                <th className="date">{T("Create time", "作成日時")}</th>
                <th className="state">{T("Status", "状態")}</th>
                <th className="operate">{T("Operate", "操作")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={r.enabled ? "" : "paused"}>
                  <td className="signs">
                    <span aria-hidden="true">
                      {signs(r.body).map((n, i) => (
                        <Fragment key={n}>
                          {i === 1 && <Icon n="right" size={10} />}
                          <i>
                            <Icon n={n} />
                          </i>
                        </Fragment>
                      ))}
                    </span>
                  </td>
                  <td className="what">
                    <b>{r.name}</b>
                    <small>{say(r)}</small>
                    {lost(r) && (
                      <small className="problem">
                        {r.body.kind === "sweep"
                          ? T(
                              "The folder no longer exists, so this rule does nothing.",
                              "フォルダが存在しないため、このルールは実行されません。",
                            )
                          : (r.body as Flow).inside
                            ? T(
                                "The folder no longer exists, so this rule does nothing.",
                                "フォルダが存在しないため、このルールは実行されません。",
                              )
                            : T(
                                "The folder no longer exists, so records stay where they are.",
                                "フォルダが存在しないため、記録は移動されません。",
                              )}
                      </small>
                    )}
                  </td>
                  <td className="date">{when(r.createdAt)}</td>
                  <td className="state">
                    <span className={r.enabled ? "active" : ""}>
                      {r.enabled ? T("Active", "有効") : T("Inactive", "無効")}
                    </span>
                  </td>
                  <td className="operate">
                    <span>
                      <Toggle
                        on={r.enabled}
                        label={T(`Turn on ${r.name}`, `「${r.name}」をオンにする`)}
                        onChange={(on) => toggle(r, on)}
                      />
                      <IconButton
                        icon="edit"
                        size={16}
                        label={T(`Edit ${r.name}`, `「${r.name}」を編集`)}
                        onClick={() => edit(r)}
                      />
                      <IconButton
                        icon="trash"
                        size={16}
                        label={T(`Delete ${r.name}`, `「${r.name}」を削除`)}
                        onClick={() =>
                          show(
                            <Confirm
                              title={T(`Delete “${r.name}”?`, `「${r.name}」を削除しますか？`)}
                              action={T("Delete", "削除")}
                              onYes={() =>
                                void attempt(
                                  () => rulesApi.removeRule(r.id),
                                  T("Rule deleted.", "ルールを削除しました。"),
                                )
                              }
                            >
                              {T(
                                "Records it already changed stay as they are.",
                                "すでに処理された記録はそのまま残ります。",
                              )}
                            </Confirm>,
                          )
                        }
                      />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty
            art={flows ? "bolt" : "trash"}
            title={
              flows
                ? T("No automation rules yet", "自動化ルールはまだありません")
                : T("Nothing is deleted automatically", "自動で削除される記録はありません")
            }
            action={add}
          >
            {flows
              ? T(
                  "For example, move every record that mentions a client to that client’s folder.",
                  "例：取引先の名前が出てくる記録を、その取引先のフォルダに移動する。",
                )
              : T(
                  "Records and the trash are kept until someone deletes them.",
                  "記録とゴミ箱の中身は、誰かが削除するまで残ります。",
                )}
          </Empty>
        ))}
    </div>
  );
}

const places = (folders: Folder[] | null) =>
  inOrder(folders ?? [])
    .filter(({ f }) => f.level === 2)
    .map(
      ({ f }) =>
        [
          f.id,
          folderPath(folders!, f.id)
            .map((x) => x.name)
            .join(" / "),
        ] as const,
    );
type Save = (name: string, body: Flow | Sweep, enabled?: boolean) => Promise<boolean>;
/** The frame of a deletion rule. It stays open when saving fails, so nothing has to be typed again. */
function RuleDialog({
  r,
  title,
  name,
  setName,
  ready,
  save,
  children,
}: {
  r?: Rule;
  title: string;
  name: string;
  setName: (v: string) => void;
  ready: boolean;
  save: () => Promise<boolean>;
  children: React.ReactNode;
}) {
  const { show } = useApp(),
    [busy, setBusy] = useState(false),
    ok = Boolean(name.trim()) && ready && !busy;
  return (
    <Dialog
      title={title}
      wide
      onClose={() => show(null)}
      onSubmit={async () => {
        if (!ok) return;
        setBusy(true);
        if (await save()) show(null);
        else setBusy(false);
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!ok}>
            {r ? T("Save", "保存") : T("Create", "作成")}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{T("Name", "名前")}</span>
        <input
          autoFocus
          value={name}
          maxLength={80}
          placeholder={T("Name this rule", "ルールの名前")}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {children}
    </Dialog>
  );
}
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
function FlowDialog({ r, onSave }: { r?: Rule<Flow>; onSave: Save }) {
  const { show, folders, session } = useApp(),
    { custom } = useTemplates(),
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
  const withLost = (list: (readonly [string, string])[], id: string | null, gone: string) =>
      id && !list.some(([x]) => x === id) ? [...list, [id, gone] as const] : list,
    noFolder = T("Place no longer exists", "存在しない場所"),
    pick = ["", T("Choose a project or folder", "プロジェクト・フォルダを選択")] as const;
  const spaces = (id: string | null) => withLost([...(id ? [] : [pick]), ...places(folders)], id, noFolder);
  const templates = withLost(
    [
      ["", T("Auto", "自動")],
      ...custom.map((t) => [t.id, t.name] as const),
      ...BUILT_IN.map((t) => [t.id, TT(t.name)] as const),
    ],
    b.template,
    T("Deleted template", "削除済みのテンプレート"),
  );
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
        actions={
          <>
            <button type="button" className="button" onClick={() => show(null)}>
              {T("Cancel", "キャンセル")}
            </button>
            <button className="button primary" disabled={!ok}>
              {r ? T("Save", "保存") : T("Create automation", "自動化を作成")}
            </button>
          </>
        }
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
                <label className="field">
                  <span>{T("Project or folder", "プロジェクト・フォルダ")}</span>
                  <Select
                    value={b.inside ?? ""}
                    options={spaces(b.inside)}
                    onChange={(v) => set({ inside: v || null })}
                  />
                  <small>
                    {T("Folders inside it are not included.", "その中のフォルダは対象に含まれません。")}
                  </small>
                </label>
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
                <div className="config">
                  {a === "minutes" && (
                    <>
                      <label className="field">
                        <span>{T("Template", "テンプレート")}</span>
                        <Select
                          value={b.template ?? ""}
                          options={templates}
                          onChange={(v) => set({ template: v || null })}
                        />
                      </label>
                      <label className="field">
                        <span>{T("Language", "言語")}</span>
                        <Select
                          value={b.minutesLanguage ?? ""}
                          options={[
                            ["", T("As in my preferences", "環境設定に従う")],
                            ...writtenChoices().slice(1),
                          ]}
                          onChange={(v) => set({ minutesLanguage: (v || null) as Written | null })}
                        />
                      </label>
                    </>
                  )}
                  {a === "folder" && (
                    <label className="field">
                      <span>{T("Project or folder", "プロジェクト・フォルダ")}</span>
                      <Select
                        value={b.folder ?? ""}
                        options={spaces(b.folder)}
                        onChange={(v) => set({ folder: v || null })}
                      />
                    </label>
                  )}
                  {a === "translate" && (
                    <label className="field">
                      <span>{T("Translate to", "翻訳先の言語")}</span>
                      <Select
                        value={b.translate ?? ""}
                        options={[
                          ...(b.translate ? [] : [["", T("Choose a language", "言語を選択")] as const]),
                          ...writtenChoices().slice(1),
                        ]}
                        onChange={(v) => set({ translate: (v || null) as Written | null })}
                      />
                    </label>
                  )}
                  {a === "webhook" && (
                    <label className="field">
                      <span>{T("Webhook URL", "Webhook URL")}</span>
                      <input
                        type="url"
                        value={b.webhook ?? ""}
                        maxLength={MAX_WEBHOOK_URL}
                        placeholder="https://hooks.slack.com/services/…"
                        onChange={(e) => set({ webhook: e.target.value })}
                      />
                      {b.webhook && !safeWebhook(b.webhook) ? (
                        <small className="problem">
                          {T(
                            "Enter a public https:// webhook URL.",
                            "公開されている https:// の Webhook URL を入力してください。",
                          )}
                        </small>
                      ) : (
                        <small>
                          {T(
                            "Works with Slack, Discord, or any HTTPS endpoint. Sends the title, minutes and link.",
                            "Slack・Discord・任意の HTTPS エンドポイントに対応。タイトル・議事録・リンクを送信します。",
                          )}
                        </small>
                      )}
                    </label>
                  )}
                  {(a === "folder" || (a === "minutes" && inside)) && (
                    <p className="hint">
                      {a === "folder"
                        ? T(
                            "A record that was saved to a project or folder by hand stays there.",
                            "保存先を自分で選んだ記録は移動されません。",
                          )
                        : T(
                            "Minutes that were edited by hand are kept.",
                            "手動で編集された議事録は変更されません。",
                          )}
                    </p>
                  )}
                </div>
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
function SweepDialog({ r, onSave }: { r?: Rule<Sweep>; onSave: Save }) {
  const { folders } = useApp(),
    [b, setB] = useState<Sweep>(r?.body ?? NEW_SWEEP),
    [typed, setTyped] = useState<string | null>(r?.name ?? null),
    [count, setCount] = useState<number | null>(null),
    records = b.what === "records";
  const name =
    typed ??
    (records
      ? T(`Trash records after ${span(b.days)}`, `${span(b.days)}後にゴミ箱へ移動`)
      : T(`Empty the trash after ${span(b.days)}`, `${span(b.days)}後にゴミ箱を空にする`));
  useEffect(() => {
    let stale = false;
    setCount(null);
    rulesApi.ruleCount(b, r?.id).then(
      (n) => {
        if (!stale) setCount(n);
      },
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [b.what, b.days, b.folder]);
  const spaces = [["", T("Everywhere", "すべての場所")], ...places(folders)] as (readonly [string, string])[];
  if (b.folder && !spaces.some(([id]) => id === b.folder))
    spaces.push([b.folder, T("Place no longer exists", "存在しない場所")]);
  return (
    <RuleDialog
      r={r}
      title={
        r
          ? T("Edit auto-deletion rule", "自動削除ルールを編集")
          : T("New auto-deletion rule", "自動削除ルールを作成")
      }
      name={name}
      setName={setTyped}
      ready
      save={() => onSave(name.trim(), b)}
    >
      <fieldset className="ways">
        <legend>{T("What to do", "実行する内容")}</legend>
        <label>
          <input
            type="radio"
            name="what"
            checked={records}
            onChange={() => setB({ ...b, what: "records" })}
          />
          <span>
            {T("Move old records to the trash", "古い記録をゴミ箱に移動")}
            <small>{T("They can be restored from there.", "ゴミ箱から元に戻せます。")}</small>
          </span>
        </label>
        <label>
          <input
            type="radio"
            name="what"
            checked={!records}
            onChange={() => setB({ ...b, what: "trash", folder: null })}
          />
          <span>
            {T("Empty the trash", "ゴミ箱を空にする")}
            <small>
              {T(
                "Deletes recordings, transcripts and minutes for good.",
                "録音、文字起こし、議事録を完全に削除します。",
              )}
            </small>
          </span>
        </label>
      </fieldset>
      <div className={records ? "pair" : ""}>
        <label className="field">
          <span>
            {records
              ? T("Older than", "作成からの経過日数")
              : T("In the trash longer than", "ゴミ箱に入れてからの日数")}
          </span>
          <Select
            value={String(b.days)}
            options={SWEEP_DAYS.map((d) => [String(d), span(d)] as const)}
            onChange={(d) => setB({ ...b, days: Number(d) })}
          />
        </label>
        {records && (
          <label className="field">
            <span>{T("Where", "対象の場所")}</span>
            <Select
              value={b.folder ?? ""}
              options={spaces}
              onChange={(v) => setB({ ...b, folder: v || null })}
            />
          </label>
        )}
      </div>
      <p className={`notice ${records || !count ? "" : "bad"}`} role="status">
        <Icon n={records || !count ? "info" : "alert"} />
        {count === null
          ? T("Counting…", "確認しています…")
          : count === 0
            ? T(
                "Nothing matches today. The rule runs once a day.",
                "現在、対象の記録はありません。ルールは1日1回実行されます。",
              )
            : records
              ? T(
                  `${N(count, "record", "records", "")} will move to the trash tonight. The rule runs once a day.`,
                  `今夜、${count}件の記録がゴミ箱に移動されます。ルールは1日1回実行されます。`,
                )
              : T(
                  `${N(count, "record", "records", "")} will be deleted for good tonight. This cannot be undone.`,
                  `今夜、${count}件の記録が完全に削除されます。元に戻すことはできません。`,
                )}
      </p>
    </RuleDialog>
  );
}
