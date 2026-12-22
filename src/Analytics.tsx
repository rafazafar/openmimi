import { type CSSProperties, useEffect, useMemo, useState } from "react";
import type { AiKind, Analytics as Data, Period } from "../shared/analytics";
import { api } from "./api";
import { needsAccounts } from "./people";
import { length, message, T, usePrefs } from "./prefs";
import { useApp } from "./store";
import { Select } from "./ui";

const DAY = 86_400_000;
type Column = { key: number; label: string; full: string; records: number; seconds: number };
/** Days for a month, weeks for a quarter, months for a year: few enough columns to read. */
function columns(d: Data, period: Period, lang: string): Column[] {
  const by = new Map(d.days.map((x) => [x.day, x])), out: Column[] = [], first = d.today - period + 1, say = (day: number, o: Intl.DateTimeFormatOptions) => new Date(day * DAY).toLocaleDateString(lang === "ja" ? "ja-JP" : "en-US", { ...o, timeZone: "UTC" });
  for (let day = first; day <= d.today; day++) {
    const month = new Date(day * DAY).getUTCMonth(), fresh = period === 365 ? !out.length || new Date((day - 1) * DAY).getUTCMonth() !== month : period === 90 ? (day - first) % 7 === 0 : true;
    if (fresh) {
      const short = say(day, period === 365 ? { month: "short" } : { month: "numeric", day: "numeric" }), end = Math.min(d.today, day + 6);
      out.push({ key: day, label: short, full: period === 365 ? say(day, { year: "numeric", month: "long" }) : period === 90 ? `${say(day, { month: "short", day: "numeric" })} – ${say(end, { month: "short", day: "numeric" })}` : say(day, { month: "short", day: "numeric", weekday: "short" }), records: 0, seconds: 0 });
    }
    const x = by.get(day), c = out.at(-1)!;
    if (x) { c.records += x.records; c.seconds += x.seconds; }
  }
  return out;
}
const TIMES = [60, 120, 300, 600, 1200, 1800, 3600, 7200, 10800, 18000, 36000, 72000, 180000, 360000], COUNTS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
/** The smallest round step that needs at most four lines. */
const scale = (most: number, steps: number[]) => { const step = steps.find((s) => most / s <= 4) ?? steps.at(-1)! * Math.ceil(most / steps.at(-1)! / 4), top = Math.max(1, Math.ceil(most / step)) * step; return { top, lines: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) }; };

function Columns({ title, data, of, format, steps }: { title: string; data: Column[]; of: "records" | "seconds"; format: (n: number) => string; steps: number[] }) {
  const [on, setOn] = useState<number | null>(null), { top, lines } = scale(Math.max(...data.map((c) => c[of])), steps), every = Math.ceil(data.length / 8), shown = on === null ? null : data[on];
  return (
    <figure className="columns">
      <figcaption>{title}</figcaption>
      <div className="plot" style={{ "--n": data.length } as CSSProperties} onPointerLeave={() => setOn(null)}>
        {lines.map((l) => <span key={l} className="line" style={{ bottom: `${(l / top) * 100}%` }} aria-hidden="true"><i>{format(l)}</i></span>)}
        <ul>{data.map((c, i) => <li key={c.key} tabIndex={0} aria-label={`${c.full}: ${format(c[of])}`} className={on === i ? "on" : ""} onPointerEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)}>
          <span className="bar" style={{ height: `${(c[of] / top) * 100}%` }} />{i % every === 0 && <span className="tick">{c.label}</span>}</li>)}</ul>
        {shown && <div className="tip" aria-hidden="true" style={{ left: `clamp(70px, ${((on! + 0.5) / data.length) * 100}%, calc(100% - 70px))`, bottom: `calc(${(shown[of] / top) * 100}% + 8px)` }}><b>{format(shown[of])}</b><span>{shown.full}</span></div>}
      </div>
    </figure>
  );
}

const KINDS = (): Record<AiKind, string> => ({ minutes: T("Minutes", "議事録"), ask: T("Ask AI", "AIに質問"), translate: T("Translation", "翻訳"), insights: T("Insights", "分析") });
export function Analytics() {
  const { version, session } = useApp(), { lang } = usePrefs(), [period, setPeriod] = useState<Period>(30), [who, setWho] = useState<"all" | "me">("all"), [got, setGot] = useState<{ period: Period; data: Data } | null>(null), [problem, setProblem] = useState(""), [table, setTable] = useState(false);
  useEffect(() => { let stale = false; api.analytics(period, who === "me").then((data) => { if (!stale) { setGot({ period, data }); setProblem(""); } }, (e) => { if (!stale) setProblem(message(e)); }); return () => { stale = true; }; }, [version, period, who]);
  const data = useMemo(() => (got ? columns(got.data, got.period, lang) : []), [got, lang]), sum = (k: "records" | "seconds") => data.reduce((n, c) => n + c[k], 0), records = sum("records"), seconds = sum("seconds"), names = KINDS(), count = (n: number) => n.toLocaleString(lang === "ja" ? "ja-JP" : "en-US");
  const ai = (Object.keys(names) as AiKind[]).map((k) => ({ kind: k, requests: 0, tokens: 0, ...got?.data.ai.find((x) => x.kind === k) })), most = Math.max(1, ...ai.map((x) => x.tokens));
  const tile = (name: string, value: string) => <div><dt>{name}</dt><dd>{got ? value : "--"}</dd></div>;
  return (
    <div className="analytics">
      <div className="library-bar">
        <Select aria-label={T("Period", "期間")} value={String(period)} options={[["7", T("Last 7 days", "過去7日間")], ["30", T("Last 30 days", "過去30日間")], ["90", T("Last 90 days", "過去90日間")], ["365", T("Last 12 months", "過去12か月")]]} onChange={(p) => setPeriod(Number(p) as Period)} />
        <span title={session.accounts ? undefined : needsAccounts()}><Select<"all" | "me"> aria-label={T("Whose activity", "対象")} disabled={!session.accounts} value={who} options={[["all", T("Whole workspace", "ワークスペース全体")], ["me", T("Only me", "自分のみ")]]} onChange={setWho} /></span>
        <button type="button" className="button push" aria-pressed={table} onClick={() => setTable(!table)}>{table ? T("Show charts", "グラフで表示") : T("Show as table", "表で表示")}</button>
      </div>
      {problem && <p role="alert" className="problem">{problem}</p>}
      <dl className="tiles">{tile(T("Transcribed", "文字起こし"), length(seconds))}{tile(T("Records", "記録"), count(records))}{tile(T("Average length", "平均時間"), records ? length(Math.round(seconds / records)) : "--")}{tile(T("AI requests", "AIへのリクエスト"), count(ai.reduce((n, x) => n + x.requests, 0)))}</dl>
      {got && (table ? <table><thead><tr><th>{T("Period", "期間")}</th><th className="num">{T("Transcribed", "文字起こし")}</th><th className="num">{T("Records", "記録")}</th></tr></thead><tbody>{data.map((c) => <tr key={c.key}><td>{c.full}</td><td className="num">{length(c.seconds)}</td><td className="num">{count(c.records)}</td></tr>)}</tbody></table>
        : records ? <div className="charts"><Columns title={T("Time transcribed", "文字起こし時間")} data={data} of="seconds" format={length} steps={TIMES} /><Columns title={T("New records", "新しい記録")} data={data} of="records" format={count} steps={COUNTS} /></div>
        : <p className="none">{T("No records in this period.", "この期間の記録はありません。")}</p>)}
      <h2>{T("AI usage", "AIの利用状況")}</h2>
      <table className="ai-use"><thead><tr><th>{T("Feature", "機能")}</th><th className="num">{T("Requests", "リクエスト")}</th><th className="num">{T("Tokens", "トークン")}</th><th aria-hidden="true" /></tr></thead>
        <tbody>{ai.map((x) => <tr key={x.kind}><td>{names[x.kind]}</td><td className="num">{got ? count(x.requests) : "--"}</td><td className="num">{got ? count(x.tokens) : "--"}</td><td aria-hidden="true"><span className="share"><i style={{ width: `${(x.tokens / most) * 100}%` }} /></span></td></tr>)}</tbody></table>
      <p className="hint">{T("Records in the trash are counted. Records deleted for good are not.", "ゴミ箱の中の記録も含みます。完全に削除した記録は含みません。")}</p>
    </div>
  );
}
