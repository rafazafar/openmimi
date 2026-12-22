import { Fragment, useEffect, useState } from "react";
import { type Written, WRITTEN } from "../shared/languages";
import { acts, type Flow, MAX_RULE_WORDS, type Rule, type Sweep, SWEEP_DAYS } from "../shared/rules";
import { BUILT_IN } from "../shared/templates";
import { type Folder, folderPath, type Language } from "../shared/types";
import { api } from "./api";
import { Confirm } from "./Library";
import { writtenChoices } from "./Minutes";
import { inOrder, languageChoices } from "./New";
import { message, N, spokenName, T, TT, when } from "./prefs";
import { Toggle } from "./Settings";
import { useApp } from "./store";
import { useTemplates } from "./Templates";
import { Dialog, Empty, Icon, IconButton, type IconName, Select, Tabs } from "./ui";

const span = (days: number) => (days === 365 ? T("1 year", "1年") : days === 730 ? T("2 years", "2年") : T(`${days} days`, `${days}日`));
const NEW_FLOW: Flow = { kind: "flow", words: [], media: "any", spoken: null, folder: null, template: null, minutesLanguage: null, translate: null };
const NEW_SWEEP: Sweep = { kind: "sweep", what: "records", days: 90, folder: null };
const splitWords = (text: string) => [...new Set(text.split(/[,、\n]/).map((w) => w.trim().slice(0, 100)).filter(Boolean))].slice(0, MAX_RULE_WORDS);

/** What sets a rule off, then what it does. */
const signs = (b: Flow | Sweep): IconName[] => (b.kind === "sweep" ? ["clock", "trash"] : ["text", ...(b.folder ? ["folderMove" as const] : []), ...(b.template || b.minutesLanguage ? ["spark" as const] : []), ...(b.translate ? ["translate" as const] : [])]);
/** What a rule does, in one or two sentences. */
function useDescribe() {
  const { folders } = useApp(), { custom } = useTemplates();
  const place = (id: string) => folders?.find((f) => f.id === id)?.name, lost = (r: Rule) => Boolean(folders && r.body.folder && !place(r.body.folder));
  const say = ({ body: b }: Rule): string => {
    if (b.kind === "sweep") return b.what === "trash" ? T(`Deletes records for good after ${span(b.days)} in the trash.`, `ゴミ箱に入れてから${span(b.days)}経った記録を完全に削除します。`)
      : b.folder ? T(`Moves records in “${place(b.folder) ?? "?"}” to the trash after ${span(b.days)}.`, `「${place(b.folder) ?? "?"}」内の記録を${span(b.days)}後にゴミ箱に移動します。`) : T(`Moves records to the trash after ${span(b.days)}.`, `記録を${span(b.days)}後にゴミ箱に移動します。`);
    const quoted = b.words.slice(0, 3).map((w) => T(`“${w}”`, `「${w}」`)).join(T(" or ", "または")) + (b.words.length > 3 ? "…" : "");
    const when = [b.words.length > 0 && T(`mentions ${quoted}`, `${quoted}を含む`), b.media !== "any" && (b.media === "video" ? T("is a video", "動画") : T("is audio", "音声")), b.spoken && T(`is in ${spokenName(b.spoken)}`, `言語が${spokenName(b.spoken)}`)].filter(Boolean);
    const template = b.template && (BUILT_IN.find((t) => t.id === b.template) ? TT(BUILT_IN.find((t) => t.id === b.template)!.name) : custom.find((t) => t.id === b.template)?.name ?? T("a deleted template", "削除済みのテンプレート"));
    const then = [b.folder && T(`move to “${place(b.folder) ?? "?"}”`, `「${place(b.folder) ?? "?"}」に移動`), template && T(`use the template ${template}`, `テンプレート「${template}」を使用`), b.minutesLanguage && T(`generate minutes in ${WRITTEN[b.minutesLanguage][0]}`, `議事録を${WRITTEN[b.minutesLanguage][1]}で生成`), b.translate && T(`translate to ${WRITTEN[b.translate][0]}`, `${WRITTEN[b.translate][1]}に翻訳`)].filter(Boolean);
    return T(`${when.length ? `When a new record ${when.join(" and ")}` : "For every new record"}: ${then.join(", ")}.`, `${when.length ? `${when.join("、")}の新しい記録` : "すべての新しい記録"}：${then.join("、")}`);
  };
  return { say, lost };
}

export function Automations() {
  const { version, show, attempt } = useApp(), [tab, setTab] = useState<"flow" | "sweep">("flow"), [list, setList] = useState<Rule[] | null>(null), [problem, setProblem] = useState(""), { say, lost } = useDescribe();
  useEffect(() => { let stale = false; api.rules().then((r) => { if (!stale) { setList(r); setProblem(""); } }, (e) => { if (!stale) setProblem(message(e)); }); return () => { stale = true; }; }, [version]);
  const shown = list?.filter((r) => r.body.kind === tab) ?? [], flows = tab === "flow";
  const edit = (r?: Rule) => { const save = (name: string, body: Flow | Sweep) => attempt(() => (r ? api.changeRule(r.id, { name, body }) : api.makeRule(name, body)), T("Rule saved.", "ルールを保存しました。")); show(flows ? <FlowDialog r={r as Rule<Flow> | undefined} onSave={save} /> : <SweepDialog r={r as Rule<Sweep> | undefined} onSave={save} />); };
  const toggle = (r: Rule, enabled: boolean) => {
    // Shown at once. The list is loaded again either way, so a failure puts it back.
    setList((l) => l!.map((x) => (x.id === r.id ? { ...x, enabled } : x)));
    void attempt(() => api.changeRule(r.id, { enabled })).then((ok) => { if (!ok) setList((l) => l!.map((x) => (x.id === r.id ? { ...x, enabled: !enabled } : x))); });
  };
  const add = <button type="button" className="button primary" onClick={() => edit()}><Icon n="plus" size={14} />{flows ? T("Create automation", "自動化を作成") : T("Create rule", "ルールを作成")}</button>;
  return (
    <div className="vocabulary rules">
      <Tabs value={tab} onChange={setTab} label={T("Kind of rule", "ルールの種類")} options={[["flow", T("Automation rules", "自動化ルール")], ["sweep", T("Auto-deletion rules", "自動削除ルール")]]} />
      <div className="library-bar"><p className="hint">{flows ? T("Sort, translate and prepare new records as soon as they are transcribed. Rules apply to the records you create.", "文字起こしが終わった新しい記録を、自動で整理・翻訳・準備します。自分が作成した記録に適用されます。")
        : T("Clear out old records once a day. Rules apply to the records you created. Starred records are never moved to the trash.", "古い記録を1日1回整理します。自分が作成した記録に適用されます。スター付きの記録がゴミ箱に移動されることはありません。")}</p>{shown.length > 0 && add}</div>
      {problem && <p role="alert" className="problem">{problem}</p>}
      {list && (shown.length ? <table>
        <thead><tr><th className="signs"><span className="sr">{T("Kind", "種類")}</span></th><th>{flows ? T("Automation", "自動化") : T("Rule", "ルール")}</th><th className="date">{T("Create time", "作成日時")}</th><th className="state">{T("Status", "状態")}</th><th className="operate">{T("Operate", "操作")}</th></tr></thead>
        <tbody>{shown.map((r) => <tr key={r.id} className={r.enabled ? "" : "paused"}><td className="signs"><span aria-hidden="true">{signs(r.body).map((n, i) => <Fragment key={n}>{i === 1 && <Icon n="right" size={10} />}<i><Icon n={n} /></i></Fragment>)}</span></td><td className="what"><b>{r.name}</b><small>{say(r)}</small>{lost(r) && <small className="problem">{r.body.kind === "sweep" ? T("The folder no longer exists, so this rule does nothing.", "フォルダが存在しないため、このルールは実行されません。") : T("The folder no longer exists, so records stay where they are.", "フォルダが存在しないため、記録は移動されません。")}</small>}</td>
          <td className="date">{when(r.createdAt)}</td><td className="state"><span className={r.enabled ? "active" : ""}>{r.enabled ? T("Active", "有効") : T("Inactive", "無効")}</span></td>
          <td className="operate"><span><Toggle on={r.enabled} label={T(`Turn on ${r.name}`, `「${r.name}」をオンにする`)} onChange={(on) => toggle(r, on)} /><IconButton icon="edit" size={16} label={T(`Edit ${r.name}`, `「${r.name}」を編集`)} onClick={() => edit(r)} /><IconButton icon="trash" size={16} label={T(`Delete ${r.name}`, `「${r.name}」を削除`)} onClick={() => show(<Confirm title={T(`Delete “${r.name}”?`, `「${r.name}」を削除しますか？`)} action={T("Delete", "削除")} onYes={() => void attempt(() => api.removeRule(r.id), T("Rule deleted.", "ルールを削除しました。"))}>{T("Records it already changed stay as they are.", "すでに処理された記録はそのまま残ります。")}</Confirm>)} /></span></td></tr>)}</tbody>
      </table> : <Empty art={flows ? "bolt" : "trash"} title={flows ? T("No automation rules yet", "自動化ルールはまだありません") : T("Nothing is deleted automatically", "自動で削除される記録はありません")} action={add}>{flows ? T("For example, move every record that mentions a client to that client’s folder.", "例：取引先の名前が出てくる記録を、その取引先のフォルダに移動する。") : T("Records and the trash are kept until someone deletes them.", "記録とゴミ箱の中身は、誰かが削除するまで残ります。")}</Empty>)}
    </div>
  );
}

const places = (folders: Folder[] | null) => inOrder(folders ?? []).filter(({ f }) => f.level === 2).map(({ f }) => [f.id, folderPath(folders!, f.id).map((x) => x.name).join(" / ")] as const);
type Save = (name: string, body: Flow | Sweep) => Promise<boolean>;
/** The frame both kinds of rule share. It stays open when saving fails, so nothing has to be typed again. */
function RuleDialog({ r, title, name, setName, ready, save, children }: { r?: Rule; title: string; name: string; setName: (v: string) => void; ready: boolean; save: () => Promise<boolean>; children: React.ReactNode }) {
  const { show } = useApp(), [busy, setBusy] = useState(false), ok = Boolean(name.trim()) && ready && !busy;
  return (
    <Dialog title={title} wide onClose={() => show(null)} onSubmit={async () => { if (!ok) return; setBusy(true); if (await save()) show(null); else setBusy(false); }}
      actions={<><button type="button" className="button" onClick={() => show(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary" disabled={!ok}>{r ? T("Save", "保存") : T("Create", "作成")}</button></>}>
      <label className="field"><span>{T("Name", "名前")}</span><input autoFocus value={name} maxLength={80} placeholder={T("Name this rule", "ルールの名前")} onChange={(e) => setName(e.target.value)} /></label>
      {children}
    </Dialog>
  );
}
function FlowDialog({ r, onSave }: { r?: Rule<Flow>; onSave: Save }) {
  const { folders, session } = useApp(), { custom } = useTemplates(), [name, setName] = useState(r?.name ?? ""), [b, setB] = useState<Flow>(r?.body ?? NEW_FLOW), [text, setText] = useState(r?.body.words.join(", ") ?? "");
  const set = (x: Partial<Flow>) => setB({ ...b, ...x }), keep = T("Do not change", "変更しない"), ai = session.summaries;
  const templates = [["", keep], ...custom.map((t) => [t.id, t.name] as const), ...BUILT_IN.map((t) => [t.id, TT(t.name)] as const)] as (readonly [string, string])[], spaces = [["", keep], ...places(folders)] as (readonly [string, string])[];
  if (b.folder && !spaces.some(([id]) => id === b.folder)) spaces.push([b.folder, T("Folder no longer exists", "存在しないフォルダ")]);
  if (b.template && !templates.some(([id]) => id === b.template)) templates.push([b.template, T("Deleted template", "削除済みのテンプレート")]);
  return (
    <RuleDialog r={r} title={r ? T("Edit automation rule", "自動化ルールを編集") : T("New automation rule", "自動化ルールを作成")} name={name} setName={setName} ready={acts(b)} save={() => onSave(name.trim(), { ...b, words: splitWords(text) })}>
      <fieldset className="rule-part"><legend>{T("When a new record", "対象にする新しい記録")}</legend>
        <label className="field"><span>{T("Mentions any of these words", "次のいずれかの言葉を含む")}</span><input value={text} maxLength={1000} placeholder={T("Any words. Separate several with commas.", "指定なし。複数の場合はカンマで区切ります。")} onChange={(e) => setText(e.target.value)} /></label>
        <div className="pair">
          <label className="field"><span>{T("Type", "種類")}</span><Select<Flow["media"]> value={b.media} options={[["any", T("Audio or video", "音声または動画")], ["audio", T("Audio", "音声")], ["video", T("Video", "動画")]]} onChange={(media) => set({ media })} /></label>
          <label className="field"><span>{T("Spoken language", "話されている言語")}</span><Select<Language | ""> value={b.spoken ?? ""} options={[["", T("Any language", "すべての言語")], ...languageChoices()]} onChange={(l) => set({ spoken: l || null })} /></label>
        </div>
      </fieldset>
      <fieldset className="rule-part"><legend>{T("Do this", "実行する内容")}</legend>
        <div className="pair">
          <label className="field"><span>{T("Move to folder", "フォルダに移動")}</span><Select value={b.folder ?? ""} options={spaces} onChange={(v) => set({ folder: v || null })} /></label>
          <label className="field"><span>{T("Minutes template", "議事録のテンプレート")}</span><Select value={b.template ?? ""} disabled={!ai} options={templates} onChange={(v) => set({ template: v || null })} /></label>
          <label className="field"><span>{T("Minutes language", "議事録の言語")}</span><Select value={b.minutesLanguage ?? ""} disabled={!ai} options={[["", keep], ...writtenChoices().slice(1)]} onChange={(v) => set({ minutesLanguage: (v || null) as Written | null })} /></label>
          <label className="field"><span>{T("Translate transcript to", "文字起こしの翻訳先")}</span><Select value={b.translate ?? ""} disabled={!ai} options={[["", T("Do not translate", "翻訳しない")], ...writtenChoices().slice(1)]} onChange={(v) => set({ translate: (v || null) as Written | null })} /></label>
        </div>
        <p className="hint">{ai ? T("A record that was saved to a folder by hand stays there.", "保存先のフォルダを自分で選んだ記録は移動されません。") : T("Templates and languages need OPENAI_API_KEY on the server.", "テンプレートと言語の設定には、サーバーの OPENAI_API_KEY が必要です。")}</p>
      </fieldset>
    </RuleDialog>
  );
}
function SweepDialog({ r, onSave }: { r?: Rule<Sweep>; onSave: Save }) {
  const { folders } = useApp(), [b, setB] = useState<Sweep>(r?.body ?? NEW_SWEEP), [typed, setTyped] = useState<string | null>(r?.name ?? null), [count, setCount] = useState<number | null>(null), records = b.what === "records";
  const name = typed ?? (records ? T(`Trash records after ${span(b.days)}`, `${span(b.days)}後にゴミ箱へ移動`) : T(`Empty the trash after ${span(b.days)}`, `${span(b.days)}後にゴミ箱を空にする`));
  useEffect(() => { let stale = false; setCount(null); api.ruleCount(b, r?.id).then((n) => { if (!stale) setCount(n); }, () => undefined); return () => { stale = true; }; }, [b.what, b.days, b.folder]);
  const spaces = [["", T("All folders", "すべてのフォルダ")], ...places(folders)] as (readonly [string, string])[];
  if (b.folder && !spaces.some(([id]) => id === b.folder)) spaces.push([b.folder, T("Folder no longer exists", "存在しないフォルダ")]);
  return (
    <RuleDialog r={r} title={r ? T("Edit auto-deletion rule", "自動削除ルールを編集") : T("New auto-deletion rule", "自動削除ルールを作成")} name={name} setName={setTyped} ready save={() => onSave(name.trim(), b)}>
      <fieldset className="ways"><legend>{T("What to do", "実行する内容")}</legend>
        <label><input type="radio" name="what" checked={records} onChange={() => setB({ ...b, what: "records" })} /><span>{T("Move old records to the trash", "古い記録をゴミ箱に移動")}<small>{T("They can be restored from there.", "ゴミ箱から元に戻せます。")}</small></span></label>
        <label><input type="radio" name="what" checked={!records} onChange={() => setB({ ...b, what: "trash", folder: null })} /><span>{T("Empty the trash", "ゴミ箱を空にする")}<small>{T("Deletes recordings, transcripts and minutes for good.", "録音、文字起こし、議事録を完全に削除します。")}</small></span></label>
      </fieldset>
      <div className={records ? "pair" : ""}>
        <label className="field"><span>{records ? T("Older than", "作成からの経過日数") : T("In the trash longer than", "ゴミ箱に入れてからの日数")}</span><Select value={String(b.days)} options={SWEEP_DAYS.map((d) => [String(d), span(d)] as const)} onChange={(d) => setB({ ...b, days: Number(d) })} /></label>
        {records && <label className="field"><span>{T("In folder", "対象のフォルダ")}</span><Select value={b.folder ?? ""} options={spaces} onChange={(v) => setB({ ...b, folder: v || null })} /></label>}
      </div>
      <p className={`notice ${records || !count ? "" : "bad"}`} role="status"><Icon n={records || !count ? "info" : "alert"} />{count === null ? T("Counting…", "確認しています…") : count === 0 ? T("Nothing matches today. The rule runs once a day.", "現在、対象の記録はありません。ルールは1日1回実行されます。")
        : records ? T(`${N(count, "record", "records", "")} will move to the trash tonight. The rule runs once a day.`, `今夜、${count}件の記録がゴミ箱に移動されます。ルールは1日1回実行されます。`) : T(`${N(count, "record", "records", "")} will be deleted for good tonight. This cannot be undone.`, `今夜、${count}件の記録が完全に削除されます。元に戻すことはできません。`)}</p>
    </RuleDialog>
  );
}
