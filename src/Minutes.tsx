import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { WRITTEN, type Written } from "../shared/languages";
import { allVersions } from "../shared/summaryVersions";
import type { Block, Summary } from "../shared/minutes";
import { BUILT_IN } from "../shared/templates";
import { lineOf } from "../shared/notes";
import { clock, exportMeeting } from "../shared/transcript";
import type { Meeting } from "../shared/types";
import { api, ApiError } from "./api";
import { Confirm } from "./Library";
import { MindMap } from "./MindMap";
import { message, T, TT, words } from "./prefs";
import { useApp } from "./store";
import { useTemplates } from "./Templates";
import { Dialog, go, Icon, IconButton, type IconName, Menu, type MenuItem, Select } from "./ui";

export const writtenChoices = () => [["", T("Follow transcript", "文字起こしに合わせる")], ...(Object.keys(WRITTEN) as Written[]).map((k) => [k, WRITTEN[k][1]] as const)] as (readonly [string, string])[];

type Kind = "heading" | Block["kind"];
type Row = { key: number; kind: Kind; text: string; segment: number | null; done: boolean };
let nextKey = 0;
const row = (kind: Kind, text = "", segment: number | null = null, done = false): Row => ({ key: nextKey++, kind, text, segment, done });
const toRows = (s: Summary): Row[] => s.sections.flatMap((x) => [...(x.heading ? [row("heading", x.heading)] : []), ...x.blocks.map((b) => row(b.kind, b.text, b.segment, b.done))]);
function toSummary(title: string, rows: Row[]): Summary {
  const sections: Summary["sections"] = [];
  for (const r of rows) {
    if (r.kind === "heading") { if (r.text.trim()) sections.push({ heading: r.text.trim(), blocks: [] }); continue; }
    if (!r.text.trim()) continue;
    if (!sections.length) sections.push({ heading: "", blocks: [] });
    sections.at(-1)!.blocks.push({ kind: r.kind, text: r.text.trim(), segment: r.segment, ...(r.done && r.kind === "todo" ? { done: true } : {}) });
  }
  return { title: title.trim(), sections };
}

type Saved = { language: string; summary: Summary; rev: number };
type Props = { choose: (key: string) => void; current: number | undefined; m: Meeting; edits: boolean; onSeek: (t: number) => void; onSaved: (s: Saved) => void; onReload: () => void; run: (job: Promise<unknown>) => Promise<boolean> };

export function MinutesPane({ m, current, choose, edits, onSeek, onSaved, onReload, run }: Props) {
  const { session, show, say } = useApp(), { custom, favorites } = useTemplates(), [view, setView] = useState<"summary" | "map">("summary"), [editing, setEditing] = useState<{ at: number | null } | null>(null);
  const ready = m.status === "ready", hasText = m.segments.length > 0, can = session.summaries && edits && ready && hasText, s = m.summary;
  const language = m.minutesLanguage ?? "", versions = allVersions(m);
  const label = (key: string) => WRITTEN[key as Written]?.[1] ?? T("Original", "原文");
  const saved = Object.keys(versions).sort();
  const rev = useRef(m.rev); rev.current = Math.max(rev.current, m.rev);
  useEffect(() => { if (!ready) setEditing(null); }, [ready]);

  /** Saves one version at a time, each on top of the one before. */
  const queue = useRef<Promise<unknown>>(Promise.resolve()), newest = useRef(new Map<string, Summary>());
  /** `base` is the version the change was made to, which for an open editor is not always the newest one loaded. */
  const store = (summary: Summary, base: RefObject<number>): Promise<boolean | "outdated"> => {
    newest.current.set(language, summary);
    const job = queue.current.then(async () => { const r = await api.saveMinutes(m.id, summary, base.current, m.minutesLanguage); base.current = r.rev; rev.current = Math.max(rev.current, r.rev); onSaved({ language, summary, rev: r.rev }); return true; });
    queue.current = job.catch(() => undefined);
    return job.catch((e) => {
      if (e instanceof ApiError && e.status === 409) { say(T("The minutes were changed elsewhere, so your last edit was not saved. This is the latest version.", "議事録が別の場所で変更されたため、最後の編集は保存されませんでした。最新の内容を表示しています。"), true); setEditing(null); onReload(); return "outdated"; }
      say(message(e), true, { label: T("Try again", "再試行"), run: () => void store(newest.current.get(language) ?? summary, base) }); return false;
    });
  };
  const generate = (how: { template?: string | null; language?: string | null } = {}) => {
    const target = how.language === undefined ? language : how.language ?? "";
    if (how.language !== undefined && versions[target]) { choose(target); return; }
    const go = async () => {
      await queue.current;
      const ok = await run(api.summarize(m.id, { language: m.minutesLanguage, template: m.template, ...how }));
      if (ok) choose(target);
    };
    if (versions[target]?.edited) show(<Confirm title={T("Regenerate the minutes?", "議事録を再生成しますか？")} action={T("Regenerate", "再生成")} onYes={() => void go()}>{T("Your edits to the current minutes will be replaced.", "編集した内容は、新しい議事録に置き換えられます。")}</Confirm>);
    else void go();
  };
  const name = (id: string) => custom.find((t) => t.id === id)?.name ?? (() => { const b = BUILT_IN.find((t) => t.id === id); return b && TT(b.name); })();
  const pick = (id: string): MenuItem => ({ label: name(id) ?? id, on: m.template === id, run: () => generate({ template: id }) });
  const stars = favorites.filter((id) => name(id)), rest = custom.filter((t) => !stars.includes(t.id)), basics = BUILT_IN.filter((t) => !stars.includes(t.id));
  const copy = () => void navigator.clipboard.writeText(exportMeeting(m, "md", words())).then(() => { api.exported(m.id, "copy"); say(T("Transcript and minutes copied.", "文字起こしと議事録をコピーしました。")); }, () => say(T("The browser did not allow copying.", "ブラウザがコピーを許可しませんでした。"), true));
  const tick = (section: number, block: number) => {
    const summary = { ...s!, sections: s!.sections.map((x, i) => (i !== section ? x : { ...x, blocks: x.blocks.map((b, j) => (j === block ? { ...b, done: !b.done } : b)) })) };
    onSaved({ language, summary, rev: rev.current });
    void store(summary, rev).then((ok) => { if (ok !== true) onReload(); });
  };

  return (
    <>
      <div className="minutes-bar">
        <div className="segmented" role="group" aria-label={T("View", "表示")}>
          <button type="button" aria-pressed={view === "summary"} onClick={() => setView("summary")}>{T("Summary", "要約")}</button>
          <button type="button" aria-pressed={view === "map"} disabled={!s} onClick={() => { setEditing(null); setView("map"); }}>{T("Mind map", "マインドマップ")}</button>
        </div>
        {!editing && saved.length > 0 && <div className="saved-languages" role="group" aria-label={T("Saved summaries", "保存済みの要約")}>
          {saved.length <= 2 && saved.map(key => label(key)).join("").length <= 16
            ? saved.map(key => <button type="button" key={key} aria-pressed={language === key} onClick={() => choose(key)}>{label(key)}</button>)
            : <select aria-label={T("Summary language", "要約の言語")} value={language} onChange={e => choose(e.target.value)}>{saved.map(key => <option key={key} value={key}>{label(key)}</option>)}</select>}
          {can && saved.length < writtenChoices().length && <IconButton icon="plus" size={14} label={T("Add summary language", "要約の言語を追加")} onClick={() => show(<LanguageDialog saved={saved} onRun={l => generate({ language: l })} />)} />}
        </div>}
        {can && !editing && <Menu label={T("Template", "テンプレート")} align="start" items={[
          { head: T("Generate with a template", "テンプレートを選んで生成") }, { label: T("Auto", "自動"), on: m.template === null, run: () => generate({ template: null }) },
          stars.length > 0 && { head: T("Favorites", "お気に入り") }, ...stars.map(pick), rest.length > 0 && { head: T("Custom templates", "カスタムテンプレート") }, ...rest.map((t) => pick(t.id)),
          { head: T("Default templates", "標準テンプレート") }, ...basics.map((t) => pick(t.id)), null, { label: T("Template library", "テンプレートライブラリ"), icon: "template", run: () => go("/settings/templates") }]}>
          <button type="button" className="template" title={T("Template", "テンプレート")}><Icon n="spark" /><span>{(m.template && name(m.template)) || T("Auto", "自動")}</span><Icon n="down" size={12} /></button></Menu>}
        <span className="grow" />
        {editing ? <button type="button" className="button primary small" onClick={() => setEditing(null)}>{T("Done", "完了")}</button> : <>
          {s && edits && ready && view === "summary" && <IconButton icon="edit" label={T("Edit minutes", "議事録を編集")} onClick={() => setEditing({ at: null })} />}
          {(hasText || s) && <IconButton icon="copy" label={T("Copy transcript and minutes", "文字起こしと議事録をコピー")} onClick={copy} />}
          {can && <Menu label={T("More for the minutes", "議事録のメニュー")} items={[
            { label: s ? T("Regenerate", "再生成") : T("Generate minutes", "議事録を生成"), icon: "redo", run: () => generate() },
            saved.length < writtenChoices().length && { label: T("Add summary language", "要約の言語を追加"), icon: "globe", hint: m.minutesLanguage ? WRITTEN[m.minutesLanguage as Written]?.[1] : T("Follow transcript", "文字起こしに合わせる"), run: () => show(<LanguageDialog saved={saved} onRun={(language) => generate({ language })} />) },
          ]}><IconButton icon="more" label={T("More for the minutes", "議事録のメニュー")} /></Menu>}</>}
      </div>
      {view === "map" && s ? <MindMap summary={s} name={m.name} onSaved={() => api.exported(m.id, "map")} onPick={(idx) => { const x = lineOf(m.segments, idx); if (x && m.timed !== false && (m.stored || m.link)) onSeek(x.start); }} />
        : <div className="minutes-body">
          {m.status === "summarizing" && <p className="hint" role="status"><span className="spin" aria-hidden="true" />{T("Generating minutes…", "議事録を生成しています…")}</p>}
          {s ? editing ? <Editor key={m.id} start={s} at={editing.at} rev={rev.current} onStore={store} onDone={() => setEditing(null)} />
            : <Reader current={current} s={s} m={m} onSeek={onSeek} onTick={edits && ready ? tick : undefined} onEdit={edits && ready ? (at) => setEditing({ at }) : undefined} />
            : m.status !== "summarizing" && (!session.summaries ? <p className="hint">{T("Add OPENAI_API_KEY on the server to generate minutes with decisions and action items.", "サーバーに OPENAI_API_KEY を設定すると、決定事項とアクションアイテムつきの議事録を生成できます。")}</p>
              : can ? <button type="button" className="button primary" onClick={() => generate()}><Icon n="spark" />{T("Generate minutes", "議事録を生成")}</button>
              : <p className="hint">{hasText ? T("No minutes have been generated yet.", "議事録はまだ生成されていません。") : T("The minutes appear here once the transcript is ready.", "文字起こしが完了すると、議事録がここに表示されます。")}</p>)}
        </div>}
    </>
  );
}

export function Reader({ s, m, current, onSeek, onTick, onEdit }: { current?: number | undefined; s: Summary; m: Pick<Meeting, "segments" | "timed"> & { stored?: boolean; link?: string | null; embed?: unknown }; onSeek: (t: number) => void; onTick?: (section: number, block: number) => void; onEdit?: (at: number | null) => void }) {
  const at = (idx: number | null) => { const x = lineOf(m.segments, idx); return x && m.timed !== false && !!(m.stored || m.link || m.embed) && <button type="button" className="time" aria-current={current === x.idx ? "time" : undefined} onClick={() => onSeek(x.start)} aria-label={T(`Play from ${clock(x.start)}`, `${clock(x.start)} から再生`)}><Icon n="play" size={9}/>{clock(x.start)}</button>; };
  let n = 0;
  return (
    <div className="doc" title={onEdit && T("Double-click to edit", "ダブルクリックで編集")}>
      <h2 onDoubleClick={() => onEdit?.(null)}>{s.title}</h2>
      {s.sections.map((x, i) => {
        const first = x.heading ? n++ : n;
        return <section key={i}>{x.heading && <h3 onDoubleClick={() => onEdit?.(first)}>{x.heading}</h3>}
          {x.blocks.map((b, j) => { const mine = n++; return (
            <div key={j} className={`block ${b.kind} ${b.done ? "done" : ""}`} onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("button, input")) onEdit?.(mine); }}>
              {b.kind === "todo" && <input type="checkbox" checked={Boolean(b.done)} disabled={!onTick} aria-label={T("Done", "完了")} onChange={() => onTick?.(i, j)} />}<p>{b.text} {at(b.segment)}</p></div>); })}</section>;
      })}
    </div>
  );
}

const KINDS = (): [Kind, IconName, string][] => [["heading", "heading", T("Heading", "見出し")], ["text", "text", T("Text", "本文")], ["bullet", "list", T("Bulleted list", "箇条書き")], ["todo", "todo", T("To-do list", "チェックリスト")]];
/** The minutes as a list of lines, saved a moment after every change. */
function Editor({ start, at, rev, onStore, onDone }: { start: Summary; at: number | null; rev: number; onStore: (s: Summary, base: RefObject<number>) => Promise<boolean | "outdated">; onDone: () => void }) {
  const [title, setTitle] = useState(start.title), [rows, setRows] = useState(() => { const r = toRows(start); return r.length ? r : [row("text")]; }), [on, setOn] = useState<number | null>(at === null ? null : rows[at]?.key ?? null), [state, setState] = useState<"saved" | "waiting" | "failed">("saved");
  const box = useRef<HTMLDivElement>(null), focus = useRef<{ key: number; end: boolean } | null>(at === null || !rows[at] ? null : { key: rows[at]!.key, end: true }), now = useRef({ title, rows }), base = useRef(rev), dirty = useRef(false);
  now.current = { title, rows };
  const flush = useRef(async () => { if (!dirty.current) return; dirty.current = false; const { title, rows } = now.current; const ok = await onStore(toSummary(title || start.title, rows), base); if (ok === false) dirty.current = true; if (!dirty.current || ok === false) setState(ok === false ? "failed" : "saved"); });
  useEffect(() => { if (state !== "waiting") return; const t = setTimeout(() => void flush.current(), 900); return () => clearTimeout(t); }, [title, rows, state]);
  // A lost connection usually comes back, so an edit that could not be saved is tried again.
  useEffect(() => { if (state !== "failed") return; const t = setTimeout(() => void flush.current(), 8000); return () => clearTimeout(t); }, [state, rows, title]);
  useEffect(() => { if (state === "saved") return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", warn); return () => removeEventListener("beforeunload", warn); }, [state]);
  useEffect(() => { const f = flush.current; return () => { void f(); }; }, []);
  useLayoutEffect(() => {
    const f = focus.current; if (!f) return; focus.current = null;
    const el = box.current?.querySelector<HTMLTextAreaElement>(`[data-key="${f.key}"]`); el?.focus(); const to = f.end ? el?.value.length ?? 0 : 0; el?.setSelectionRange(to, to);
  });
  const change = (f: (r: Row[]) => Row[]) => { dirty.current = true; setState("waiting"); setRows(f); };
  const set = (key: number, x: Partial<Row>) => change((r) => r.map((q) => (q.key === key ? { ...q, ...x } : q)));
  const key = (e: KeyboardEvent<HTMLTextAreaElement>, r: Row, i: number) => {
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget, start = el.selectionStart, end = el.selectionEnd;
    if (e.key === "Escape") { e.preventDefault(); onDone(); }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      // Enter on an empty list line ends the list, as in any editor.
      if (!r.text && r.kind !== "text") return set(r.key, { kind: "text" });
      const next = row(r.kind === "heading" ? "text" : r.kind, r.text.slice(end)); focus.current = { key: next.key, end: false };
      change((all) => all.flatMap((q) => (q.key === r.key ? [{ ...q, text: r.text.slice(0, start) }, next] : [q])));
    }
    if (e.key === "Backspace" && start === 0 && end === 0) {
      if (r.kind !== "text") { e.preventDefault(); return set(r.key, { kind: "text" }); }
      const before = rows[i - 1]; if (!before) return;
      e.preventDefault();
      const joint = before.text.length; change((all) => all.filter((q) => q.key !== r.key).map((q) => (q.key === before.key ? { ...q, text: before.text + r.text } : q)));
      requestAnimationFrame(() => { const b = box.current?.querySelector<HTMLTextAreaElement>(`[data-key="${before.key}"]`); b?.focus(); b?.setSelectionRange(joint, joint); });
    }
    if (e.key === "ArrowUp" && start === 0 && rows[i - 1]) { e.preventDefault(); box.current?.querySelector<HTMLTextAreaElement>(`[data-key="${rows[i - 1]!.key}"]`)?.focus(); }
    if (e.key === "ArrowDown" && end === r.text.length && rows[i + 1]) { e.preventDefault(); box.current?.querySelector<HTMLTextAreaElement>(`[data-key="${rows[i + 1]!.key}"]`)?.focus(); }
  };
  const active = rows.find((r) => r.key === on);
  return (
    <div className="doc editing" ref={box}>
      <div className="edit-tools" role="toolbar" aria-label={T("Formatting", "書式")}>
        {KINDS().map(([k, icon, label]) => <IconButton key={k} icon={icon} label={label} aria-pressed={active?.kind === k} disabled={!active} onMouseDown={(e) => e.preventDefault()} onClick={() => active && set(active.key, { kind: k })} />)}
        <i />
        <IconButton icon="trash" label={T("Delete line", "行を削除")} disabled={!active} onMouseDown={(e) => e.preventDefault()} onClick={() => { const i = rows.indexOf(active!), next = rows[i + 1] ?? rows[i - 1]; if (next) focus.current = { key: next.key, end: true }; change((r) => (r.length > 1 ? r.filter((q) => q !== active) : [row("text")])); setOn(next?.key ?? null); }} />
        <small role="status">{state === "saved" ? <><Icon n="cloudCheck" size={14} />{T("Saved", "保存済み")}</> : state === "waiting" ? T("Saving…", "保存中…") : T("Not saved", "保存できませんでした")}</small>
      </div>
      <input className="doc-title" aria-label={T("Title of the minutes", "議事録のタイトル")} maxLength={300} value={title} onChange={(e) => { dirty.current = true; setState("waiting"); setTitle(e.target.value); }} onFocus={() => setOn(null)} />
      {rows.map((r, i) => (
        <div key={r.key} className={`block ${r.kind} ${r.done ? "done" : ""}`}>
          {r.kind === "todo" && <input type="checkbox" checked={r.done} aria-label={T("Done", "完了")} onChange={() => set(r.key, { done: !r.done })} />}
          <textarea data-key={r.key} rows={1} maxLength={5000} value={r.text} aria-label={KINDS().find(([k]) => k === r.kind)![2]} placeholder={r.key === on ? T("Type something", "入力してください") : undefined} onFocus={() => setOn(r.key)} onChange={(e) => set(r.key, { text: e.target.value })} onKeyDown={(e) => key(e, r, i)} />
        </div>))}
    </div>
  );
}

function LanguageDialog({ saved, onRun }: { saved: string[]; onRun: (l: string | null) => void }) {
  const choices = writtenChoices().filter(([key]) => !saved.includes(key));
  const { show } = useApp(), [choice, setChoice] = useState(choices[0]?.[0] ?? "");
  return (
    <Dialog title={T("Minutes language", "議事録の言語")} onClose={() => show(null)} onSubmit={() => { show(null); onRun(choice || null); }}
      actions={<><button type="button" className="button" onClick={() => show(null)}>{T("Cancel", "キャンセル")}</button><button className="button primary">{T("Generate", "生成")}</button></>}>
      <label className="field"><span>{T("Generate the minutes in", "議事録の言語")}</span><Select value={choice} options={choices} onChange={setChoice} /></label>
      <p className="hint">{T("This is for this record only. Set your default in Settings, under Preferences.", "この記録だけに適用されます。既定の言語は「設定」の「環境設定」で変更できます。")}</p>
    </Dialog>
  );
}
