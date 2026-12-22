import { useCallback, useEffect, useState } from "react";
import { WRITTEN, type Written } from "../shared/languages";
import type { Meeting } from "../shared/types";
import type { Translation } from "../shared/words";
import { api } from "./api";
import { Confirm } from "./Library";
import { message, said, setPref, T, usePrefs } from "./prefs";
import { useApp } from "./store";
import { Dialog, Icon, IconButton, Menu, type MenuItem, Select } from "./ui";

export type Shown = { lines: Record<number, string>; only: boolean };
const nameOf = (l: string) => WRITTEN[l as Written]?.[1] ?? l;

/** The translation on screen: which language, how it is shown, and everything that can be done with it. */
export function useTranslation(m: Meeting | null, edits: boolean, reload: () => Promise<unknown>) {
  const { show, say, session } = useApp(), { bilingual } = usePrefs(), [language, setLanguage] = useState<string | null>(null), [got, setGot] = useState<Translation | null>(null), state = m?.translations.find((t) => t.language === language) ?? null, only = !bilingual;
  const load = useCallback(() => (m && language ? api.translation(m.id, language).then((t) => { setGot(t); return t; }, (e) => { say(message(e), true); return null; }) : Promise.resolve(null)), [m?.id, language, say]);
  useEffect(() => { if (language && !state && m) { setLanguage(null); setGot(null); return; } if (language) void load(); }, [load, state?.status, state?.missing]);
  const working = state?.status === "working";
  useEffect(() => { if (!working) return; const t = setInterval(() => void load().then((x) => { if (x && x.status !== "working") { void reload(); if (x.error) say(T(`The translation stopped. ${said(x.error)}`, `翻訳が中断されました。${said(x.error)}`), true); } }), 2000); return () => clearInterval(t); }, [working, load, reload, say]);
  const run = async (l: string) => { try { await api.translate(m!.id, l); await reload(); setLanguage(l); } catch (e) { say(message(e), true); } };
  const ask = () => show(<TranslateDialog done={m!.translations.map((t) => t.language)} onRun={(l) => void run(l)} />);
  const may = edits && session.summaries && Boolean(m?.segments.length), shown: Shown | null = language && got?.language === language ? { lines: got.lines, only } : null;
  const remove = () => show(<Confirm title={T(`Delete the ${nameOf(language!)} translation?`, `${nameOf(language!)}の翻訳を削除しますか？`)} action={T("Delete", "削除")} onYes={() => void api.removeTranslation(m!.id, language!).then(async () => { setLanguage(null); await reload(); }, (e) => say(message(e), true))}>{T("The transcript itself stays as it is.", "文字起こし自体はそのまま残ります。")}</Confirm>);
  const items: MenuItem[] = [
    ...(m?.translations ?? []).map((t): MenuItem => ({ label: nameOf(t.language), on: t.language === language, run: () => setLanguage(t.language === language ? null : t.language) })), Boolean(m?.translations.length) && null,
    { label: T("Translate to…", "翻訳する言語を選択…"), icon: "translate", run: may ? ask : undefined, why: !session.summaries ? T("Add OPENAI_API_KEY on the server to translate.", "翻訳するには、サーバーに OPENAI_API_KEY を設定してください。") : !edits ? T("You can view this record but not change it.", "この記録は閲覧のみ可能で、変更はできません。") : T("You can translate once the transcript is ready.", "文字起こしが完了すると翻訳できます。") }];
  /** Opens the language picker at once when there is nothing else to choose from. */
  const button = m?.translations.length ? <Menu label={T("Translate", "翻訳")} items={items}><IconButton icon="translate" label={T("Translate", "翻訳")} className="wide-only" /></Menu> : <IconButton icon="translate" label={T("Translate", "翻訳")} className="wide-only" disabled={!may} onClick={ask} />;
  const bar = state && language && (
    <div className="translation-bar"><Icon n="translate" size={14} />
      <Menu label={T("Translation", "翻訳")} align="start" items={[{ label: T("Original and translation", "原文と翻訳"), on: !only, run: () => setPref({ bilingual: true }) }, { label: T("Translation only", "翻訳のみ"), on: only, run: () => setPref({ bilingual: false }) }, null, may && !working && state.missing > 0 && { label: T("Translate remaining lines", "残りの行を翻訳"), icon: "redo", run: () => void run(language) }, edits && !working && { label: T("Delete translation", "翻訳を削除"), icon: "trash", danger: true, run: remove }]}>
        <button type="button" className="link">{nameOf(language)}<Icon n="down" size={12} /></button></Menu>
      {working ? <small role="status"><span className="spin" aria-hidden="true" />{T("Translating…", "翻訳しています…")}</small> : state.missing > 0 && <small>{T(`${state.missing} ${state.missing === 1 ? "line is" : "lines are"} not translated.`, `${state.missing}行が未翻訳です。`)}{may && <button type="button" className="link" onClick={() => void run(language)}>{T("Translate", "翻訳する")}</button>}</small>}
      <span className="grow" /><IconButton icon="x" size={14} label={T("Hide translation", "翻訳を隠す")} onClick={() => setLanguage(null)} />
    </div>);
  return { shown, button, bar, menu: { label: T("Translate", "翻訳"), icon: "translate" as const, run: may ? ask : undefined, why: T("You can translate once the transcript is ready.", "文字起こしが完了すると翻訳できます。") } satisfies MenuItem };
}
/** The record as it is on screen, for downloading and copying. */
export const withTranslation = (m: Meeting, t: Shown | null): Meeting => (t ? { ...m, segments: m.segments.map((s) => { const x = t.lines[s.idx]; return x ? { ...s, text: t.only ? x : `${s.text}\n${x}` } : s; }) } : m);

function TranslateDialog({ done, onRun }: { done: string[]; onRun: (l: string) => void }) {
  const { show } = useApp(), { lang } = usePrefs(), left = (Object.keys(WRITTEN) as Written[]).filter((l) => !done.includes(l)), [choice, setChoice] = useState<Written>(left.includes(lang === "ja" ? "en" : "ja") && lang === "ja" ? "en" : left.includes(lang) ? lang : left[0]!);
  return (
    <Dialog title={T("Translate transcript", "文字起こしを翻訳")} onClose={() => show(null)} onSubmit={() => { show(null); onRun(choice); }}
      actions={<><button type="button" className="button" onClick={() => show(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary">{T("Translate", "翻訳")}</button></>}>
      <label className="field"><span>{T("Translate to", "翻訳先の言語")}</span><Select value={choice} options={left.map((l) => [l, WRITTEN[l][1]] as const)} onChange={setChoice} /></label>
      <p className="hint">{T("The original stays, and the translation appears below each line.", "原文は残り、各行の下に翻訳が表示されます。")}</p>
    </Dialog>
  );
}
