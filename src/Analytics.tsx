import { type CSSProperties, useEffect, useMemo, useState } from "react";
import type { AiKind, Analytics as Data, Period } from "../shared/analytics";
import { reportsApi } from "./api/reports";
import { saveTable } from "./Library";
import { Avatar, needsAccounts } from "./people";
import { CURRENCIES, type Currency, length, message, setPref, T, usePrefs, when } from "./prefs";
import { whyNoLog } from "./Security";
import { useApp } from "./store";
import { Dialog, go, Icon, Select, Tabs } from "./ui";

const DAY = 86_400_000;
type Column = { key: number; label: string; full: string; records: number; seconds: number };
/** Days for a month, weeks for a quarter, months for a year: few enough columns to read. */
function columns(d: Data, period: Period, lang: string): Column[] {
  const by = new Map(d.days.map((x) => [x.day, x])),
    out: Column[] = [],
    first = d.today - period + 1,
    say = (day: number, o: Intl.DateTimeFormatOptions) =>
      new Date(day * DAY).toLocaleDateString(lang === "ja" ? "ja-JP" : "en-US", { ...o, timeZone: "UTC" });
  for (let day = first; day <= d.today; day++) {
    const month = new Date(day * DAY).getUTCMonth(),
      fresh =
        period === 365
          ? !out.length || new Date((day - 1) * DAY).getUTCMonth() !== month
          : period === 90
            ? (day - first) % 7 === 0
            : true;
    if (fresh) {
      const short = say(day, period === 365 ? { month: "short" } : { month: "numeric", day: "numeric" }),
        end = Math.min(d.today, day + 6);
      out.push({
        key: day,
        label: short,
        full:
          period === 365
            ? say(day, { year: "numeric", month: "long" })
            : period === 90
              ? `${say(day, { month: "short", day: "numeric" })} – ${say(end, { month: "short", day: "numeric" })}`
              : say(day, { month: "short", day: "numeric", weekday: "short" }),
        records: 0,
        seconds: 0,
      });
    }
    const x = by.get(day),
      c = out.at(-1)!;
    if (x) {
      c.records += x.records;
      c.seconds += x.seconds;
    }
  }
  return out;
}
const TIMES = [60, 120, 300, 600, 1200, 1800, 3600, 7200, 10800, 18000, 36000, 72000, 180000, 360000],
  COUNTS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
/** The smallest round step that needs at most four lines. */
const scale = (most: number, steps: number[]) => {
  const step = steps.find((s) => most / s <= 4) ?? steps.at(-1)! * Math.ceil(most / steps.at(-1)! / 4),
    top = Math.max(1, Math.ceil(most / step)) * step;
  return { top, lines: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
};

function Columns({
  title,
  data,
  of,
  format,
  steps,
}: {
  title: string;
  data: Column[];
  of: "records" | "seconds";
  format: (n: number) => string;
  steps: number[];
}) {
  const [on, setOn] = useState<number | null>(null),
    { top, lines } = scale(Math.max(...data.map((c) => c[of])), steps),
    every = Math.ceil(data.length / 8),
    shown = on === null ? null : data[on];
  return (
    <figure className="columns">
      <figcaption>{title}</figcaption>
      <div
        className="plot"
        style={{ "--n": data.length } as CSSProperties}
        onPointerLeave={() => setOn(null)}
      >
        {lines.map((l) => (
          <span key={l} className="line" style={{ bottom: `${(l / top) * 100}%` }} aria-hidden="true">
            <i>{format(l)}</i>
          </span>
        ))}
        <ul>
          {data.map((c, i) => (
            <li
              key={c.key}
              tabIndex={0}
              aria-label={`${c.full}: ${format(c[of])}`}
              className={on === i ? "on" : ""}
              onPointerEnter={() => setOn(i)}
              onFocus={() => setOn(i)}
              onBlur={() => setOn(null)}
            >
              <span className="bar" style={{ height: `${(c[of] / top) * 100}%` }} />
              {i % every === 0 && <span className="tick">{c.label}</span>}
            </li>
          ))}
        </ul>
        {shown && (
          <div
            className="tip"
            aria-hidden="true"
            style={{
              left: `clamp(70px, ${((on! + 0.5) / data.length) * 100}%, calc(100% - 70px))`,
              bottom: `calc(${(shown[of] / top) * 100}% + 8px)`,
            }}
          >
            <b>{format(shown[of])}</b>
            <span>{shown.full}</span>
          </div>
        )}
      </div>
    </figure>
  );
}

/** What writing up one recorded hour takes, in hours: by hand, and by checking a finished transcript. Both are averages Notta publishes. */
const BY_HAND = 4,
  CHECKING = 0.5;
function Versus({
  title,
  hand,
  here,
  format,
}: {
  title: string;
  hand: number;
  here: number;
  format: (n: number) => string;
}) {
  return (
    <figure className="versus">
      <figcaption>{title}</figcaption>
      <div className="pillars">
        <div>
          <span>{format(hand)}</span>
          <i style={{ height: "100%" }} />
        </div>
        <div className="ours">
          <span className="saved">
            {T("Saved", "削減")} <b>{format(hand - here)}</b>
            <Icon n="arrow" size={14} />
          </span>
          <span>{format(here)}</span>
          <i style={{ height: `${(here / hand) * 100}%` }} />
        </div>
      </div>
      <div className="names">
        <span>{T("By hand", "手作業")}</span>
        <span>OpenMimi</span>
      </div>
    </figure>
  );
}
function RateDialog() {
  const { show } = useApp(),
    p = usePrefs(),
    [currency, setCurrency] = useState<Currency>(p.rate ? p.currency : p.lang === "ja" ? "JPY" : "USD"),
    [text, setText] = useState(p.rate ? String(p.rate) : ""),
    rate = Number(text),
    ok = Number.isFinite(rate) && rate > 0 && rate < 1e7;
  return (
    <Dialog
      title={T("Labor cost setting", "人件費の設定")}
      onClose={() => show(null)}
      onSubmit={() => {
        if (!ok) return;
        setPref({ rate, currency });
        show(null);
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!ok}>
            {T("Confirm", "確定")}
          </button>
        </>
      }
    >
      <p className="hint">
        {T(
          "Set your hourly labor cost to see what you save. It is kept in this browser only.",
          "1時間あたりの人件費を設定すると、削減額が表示されます。この設定はこのブラウザにのみ保存されます。",
        )}
      </p>
      <label className="field">
        <span>{T("Currency", "通貨")}</span>
        <Select<Currency>
          value={currency}
          options={CURRENCIES.map((c) => [c, c] as const)}
          onChange={setCurrency}
        />
      </label>
      <label className="field">
        <span>{T("Hourly rate", "時給")}</span>
        <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
    </Dialog>
  );
}

const KINDS = (): Record<AiKind, string> => ({
  minutes: T("Minutes", "議事録"),
  ask: T("Ask AI", "AIに質問"),
  translate: T("Translation", "翻訳"),
  knowledge: T("Knowledge", "ナレッジ"),
  insights: T("Insights", "分析"),
});
export function Analytics() {
  const { version, session, show, person } = useApp(),
    { lang, rate, currency } = usePrefs(),
    [period, setPeriod] = useState<Period>(30),
    [who, setWho] = useState<"all" | "me">("all"),
    [got, setGot] = useState<{ period: Period; data: Data } | null>(null),
    [problem, setProblem] = useState(""),
    [table, setTable] = useState(false);
  useEffect(() => {
    let stale = false;
    reportsApi.analytics(period, who === "me").then(
      (data) => {
        if (!stale) {
          setGot({ period, data });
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
  }, [version, period, who]);
  const data = useMemo(() => (got ? columns(got.data, got.period, lang) : []), [got, lang]),
    sum = (k: "records" | "seconds") => data.reduce((n, c) => n + c[k], 0),
    records = sum("records"),
    seconds = sum("seconds"),
    names = KINDS(),
    count = (n: number) => n.toLocaleString(lang === "ja" ? "ja-JP" : "en-US");
  const ai = (Object.keys(names) as AiKind[]).map((k) => ({
      kind: k,
      requests: 0,
      tokens: 0,
      ...got?.data.ai.find((x) => x.kind === k),
    })),
    most = Math.max(1, ...ai.map((x) => x.tokens));
  const tile = (name: string, value: string) => (
    <div>
      <dt>{name}</dt>
      <dd>{got ? value : "--"}</dd>
    </div>
  );
  const members = got?.data.members ?? [],
    hours = seconds / 3600,
    money = (n: number) =>
      n.toLocaleString(lang === "ja" ? "ja-JP" : "en-US", {
        style: "currency",
        currency,
        maximumFractionDigits: currency === "JPY" || n >= 100 ? 0 : 2,
      }),
    work = (n: number) => length(Math.round((n * 3600) / 60) * 60 || Math.round(n * 3600)),
    each = who === "all" && session.accounts && got?.data.people ? records / got.data.people : null;
  const download = () =>
    saveTable(T("Usage data", "利用データ"), [
      [T("Period", "期間"), T("Transcribed (minutes)", "文字起こし（分）"), T("Records", "記録")],
      ...data.map((c) => [c.full, Math.round(c.seconds / 6) / 10, c.records]),
    ]);
  return (
    <div className="analytics">
      <Tabs<"usage" | "log">
        value="usage"
        onChange={(t) => {
          if (t === "log") go("/settings/security");
        }}
        label={T("Analytics", "分析")}
        options={[
          ["usage", T("Usage data", "利用データ")],
          ["log", T("Log management", "ログ管理"), whyNoLog(session) !== undefined],
        ]}
      />
      <div className="library-bar">
        <Select
          aria-label={T("Period", "期間")}
          value={String(period)}
          options={[
            ["7", T("Last 7 days", "過去7日間")],
            ["30", T("Last 30 days", "過去30日間")],
            ["90", T("Last 90 days", "過去90日間")],
            ["365", T("Last 12 months", "過去12か月")],
          ]}
          onChange={(p) => setPeriod(Number(p) as Period)}
        />
        <span title={session.accounts ? undefined : needsAccounts()}>
          <Select<"all" | "me">
            aria-label={T("Whose activity", "対象")}
            disabled={!session.accounts}
            value={who}
            options={[
              ["all", T("Whole workspace", "ワークスペース全体")],
              ["me", T("Only me", "自分のみ")],
            ]}
            onChange={setWho}
          />
        </span>
        <button type="button" className="button push" onClick={() => show(<RateDialog />)}>
          {T("Labor cost setting", "人件費の設定")}
          {rate > 0 && <span className="currency">{currency}</span>}
        </button>
      </div>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      <div className="overview">
        <section>
          <h2>{T("Stats", "統計")}</h2>
          <dl className="tiles">
            {tile(T("Time transcribed", "文字起こし時間"), length(seconds))}
            {tile(T("Records created", "作成した記録"), count(records))}
            {tile(
              T("Average length per record", "1件あたりの平均時間"),
              records ? length(Math.round(seconds / records)) : "--",
            )}
            {tile(
              T("Average records per member", "メンバー1人あたりの記録"),
              each === null ? "--" : count(Math.round(each * 10) / 10),
            )}
          </dl>
        </section>
        <section>
          <header>
            <h2>{T("Insights", "分析")}</h2>
            <span
              className="how"
              tabIndex={0}
              title={T(
                "An estimate. Writing up one recorded hour takes about 4 hours by hand, or about 30 minutes when you only check a finished transcript. These are averages published by Notta.",
                "推定値です。1時間の録音の書き起こしには、手作業で約4時間、完成した文字起こしの確認だけなら約30分かかるものとして計算しています。Notta が公表している平均値です。",
              )}
            >
              {T("How is this calculated?", "計算方法")}
            </span>
          </header>
          <div className="insight-pair">
            {!got ? null : !seconds ? (
              <p className="none">
                {T("Shown once something is transcribed.", "文字起こしが完了すると表示されます。")}
              </p>
            ) : (
              <>
                <Versus
                  title={T("Working time", "作業時間")}
                  hand={hours * BY_HAND}
                  here={hours * CHECKING}
                  format={work}
                />
                {rate > 0 ? (
                  <Versus
                    title={T("Labor cost", "人件費")}
                    hand={hours * BY_HAND * rate}
                    here={hours * CHECKING * rate}
                    format={money}
                  />
                ) : (
                  <div className="ask-rate">
                    <p>
                      {T(
                        "Set your hourly labor cost to see what you save.",
                        "人件費を設定すると、削減額が表示されます。",
                      )}
                    </p>
                    <button type="button" className="button" onClick={() => show(<RateDialog />)}>
                      {T("Set labor cost", "人件費を設定")}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </div>
      <header className="section-head">
        <h2>{T("Over time", "推移")}</h2>
        <div>
          <button type="button" className="button" aria-pressed={table} onClick={() => setTable(!table)}>
            {table ? T("Show charts", "グラフで表示") : T("Show as table", "表で表示")}
          </button>
          <button type="button" className="button primary" disabled={!got} onClick={download}>
            <Icon n="download" />
            {T("Export to CSV", "CSVに書き出す")}
          </button>
        </div>
      </header>
      {got &&
        (table ? (
          <table>
            <thead>
              <tr>
                <th>{T("Period", "期間")}</th>
                <th className="num">{T("Transcribed", "文字起こし")}</th>
                <th className="num">{T("Records", "記録")}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.key}>
                  <td>{c.full}</td>
                  <td className="num">{length(c.seconds)}</td>
                  <td className="num">{count(c.records)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : records ? (
          <div className="charts">
            <Columns
              title={T("Time transcribed", "文字起こし時間")}
              data={data}
              of="seconds"
              format={length}
              steps={TIMES}
            />
            <Columns
              title={T("New records", "新しい記録")}
              data={data}
              of="records"
              format={count}
              steps={COUNTS}
            />
          </div>
        ) : (
          <p className="none">{T("No records in this period.", "この期間の記録はありません。")}</p>
        ))}
      <h2>{T("Member usage data", "メンバーの利用データ")}</h2>
      {session.accounts ? (
        <>
          <table className="members">
            <thead>
              <tr>
                <th>{T("Name & email", "名前とメールアドレス")}</th>
                <th className="num">{T("Time transcribed", "文字起こし時間")}</th>
                <th className="num">{T("Records", "記録")}</th>
                <th className="num">{T("Average length", "平均時間")}</th>
                <th className="date">{T("Join date", "参加日")}</th>
              </tr>
            </thead>
            <tbody>
              {members.map((x) => {
                const p = person(x.id);
                return (
                  p && (
                    <tr key={x.id}>
                      <td>
                        <span className="member">
                          <Avatar person={p} size={28} />
                          <span>
                            <b>{p.name}</b>
                            <small>{p.email}</small>
                          </span>
                        </span>
                      </td>
                      <td className="num">{length(x.seconds)}</td>
                      <td className="num">{count(x.records)}</td>
                      <td className="num">{x.records ? length(Math.round(x.seconds / x.records)) : "--"}</td>
                      <td className="date">{when(x.joined).slice(0, 10)}</td>
                    </tr>
                  )
                );
              })}
            </tbody>
          </table>
          <p className="hint">
            {members.length > 1
              ? T("Admins see everyone’s figures.", "管理者には全員のデータが表示されます。")
              : T(
                  "You see your own figures. Admins can see everyone’s.",
                  "表示されるのは自分のデータのみです。管理者は全員のデータを確認できます。",
                )}
          </p>
        </>
      ) : (
        <p className="hint">{needsAccounts()}</p>
      )}
      <h2>{T("AI usage", "AIの利用状況")}</h2>
      <table className="ai-use">
        <thead>
          <tr>
            <th>{T("Feature", "機能")}</th>
            <th className="num">{T("Requests", "リクエスト")}</th>
            <th className="num">{T("Tokens", "トークン")}</th>
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {ai.map((x) => (
            <tr key={x.kind}>
              <td>{names[x.kind]}</td>
              <td className="num">{got ? count(x.requests) : "--"}</td>
              <td className="num">{got ? count(x.tokens) : "--"}</td>
              <td aria-hidden="true">
                <span className="token-bar">
                  <i style={{ width: `${(x.tokens / most) * 100}%` }} />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">
        {T(
          "Records in the trash are counted. Records deleted for good are not.",
          "ゴミ箱の中の記録も含みます。完全に削除した記録は含みません。",
        )}
      </p>
    </div>
  );
}
