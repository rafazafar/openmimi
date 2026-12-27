import { Assistants } from "./Assistants";
import { Discord } from "./Discord";
import { sendRecorder } from "./Runners";
import { meetLink } from "../shared/runner";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CALENDAR_DAYS,
  type CalendarChoice,
  type CalendarEvent,
  type CalendarMode,
  type CalendarProvider,
  type CalendarRule,
  CALENDARS,
  type CalendarView,
  isCalendar,
  MAX_CHOSEN,
  type Outcome,
  OUTCOMES,
} from "../shared/calendar";
import { folderPath } from "../shared/library";
import { calendarApi } from "./api/calendar";
import { Confirm } from "./Confirm";
import { inOrder, RecordDialog } from "./New";
import { needsAccounts } from "./people";
import { message, noProject, T } from "./prefs";
import { canShareSound } from "./recorder";
import { Row, Toggle } from "./SettingsControls";
import { useApp } from "./store";
import { Dialog, Empty, go, Icon, IconButton, Link, Off, Select } from "./ui";

const calendarName = (p: CalendarProvider) =>
  T(CALENDARS[p], { google: "Google カレンダー", microsoft: "Outlook カレンダー" }[p]);
const README = "https://github.com/rafazafar/openmimi#calendars";
const settingsFor = (p: CalendarProvider) =>
  `${p.toUpperCase()}_CLIENT_ID${T(" and ", " と ")}${p.toUpperCase()}_CLIENT_SECRET`;
const finishFirst = () =>
  T("Finish the recording or upload first", "録音またはアップロードの完了後に使えます");

/** The last answer for each period, so that a page opens at once. */
const kept = new Map<string, CalendarView>();
/** The events from the start of today. Asks again when something changes and when the window gets the focus back. */
function useCalendar(days: number) {
  const { session, version } = useApp(),
    on = session.signedIn && session.accounts && session.calendars.length > 0;
  const [now, setNow] = useState(() => Date.now()),
    from = new Date(now).setHours(0, 0, 0, 0),
    key = `${session.me?.id}/${days}/${from}`;
  const [got, setGot] = useState<{ key: string; view: CalendarView } | null>(null),
    [problem, setProblem] = useState(""),
    asked = useRef(0),
    at = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current,
      to = new Date(from);
    to.setDate(to.getDate() + days);
    at.current = Date.now();
    try {
      const view = await calendarApi.calendar(from, to.getTime());
      kept.set(key, view);
      if (mine === asked.current) {
        setGot({ key, view });
        setProblem("");
      }
    } catch (e) {
      if (mine === asked.current) setProblem(message(e));
    }
  }, [key, from, days]);
  useEffect(() => {
    if (on) void load();
  }, [load, version, on]);
  useEffect(() => {
    const again = () => {
      if (on && Date.now() - at.current > 60_000) void load();
    };
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, [load, on]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return {
    view: got?.key === key ? got.view : (kept.get(key) ?? null),
    problem,
    now,
    retry: () => {
      setProblem("");
      void load();
    },
  };
}

/** Goes to the provider to allow access, and comes back to the events. */
function Connect({
  provider,
  label,
  primary,
}: {
  provider: CalendarProvider;
  label: string;
  primary?: boolean;
}) {
  const { say, busy } = useApp(),
    [going, setGoing] = useState(false);
  // Coming back with the browser's Back button can show the page as it was left.
  useEffect(() => {
    const back = () => setGoing(false);
    addEventListener("pageshow", back);
    return () => removeEventListener("pageshow", back);
  }, []);
  return (
    <button
      type="button"
      className={`button ${primary ? "primary" : ""}`}
      disabled={going || busy}
      title={busy ? finishFirst() : undefined}
      onClick={async () => {
        setGoing(true);
        try {
          location.assign(await calendarApi.connectCalendar(provider));
        } catch (e) {
          say(message(e), true);
          setGoing(false);
        }
      }}
    >
      {going && <span className="spin" aria-hidden="true" />}
      {label}
    </button>
  );
}
const connectLabel = (p: CalendarProvider) => T(`Connect ${calendarName(p)}`, `${calendarName(p)}を接続`);

function Problem({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <div className="notice bad" role="alert">
      <Icon n="alert" />
      <p>{text}</p>
      {children}
    </div>
  );
}
/** Whatever is wrong with reading the calendars, each with the way out. */
function Troubles({
  view,
  problem,
  retry,
}: {
  view: CalendarView | null;
  problem: string;
  retry: () => void;
}) {
  const again = (
    <button type="button" className="button" onClick={retry}>
      {T("Try again", "再試行")}
    </button>
  );
  return (
    <>
      {problem && <Problem text={problem}>{again}</Problem>}
      {view?.accounts.map((a) =>
        a.state === "expired" ? (
          <Problem
            key={a.provider}
            text={T(
              `Access to ${calendarName(a.provider)} has expired.`,
              `${calendarName(a.provider)}へのアクセスの有効期限が切れました。`,
            )}
          >
            <Connect provider={a.provider} label={T("Connect again", "再接続")} />
          </Problem>
        ) : (
          a.state === "unreachable" && (
            <Problem
              key={a.provider}
              text={T(
                `${calendarName(a.provider)} could not be reached.`,
                `${calendarName(a.provider)}に接続できませんでした。`,
              )}
            >
              {again}
            </Problem>
          )
        ),
      )}
    </>
  );
}

const clockAt = (ms: number) =>
  new Date(ms).toLocaleTimeString(T("en-US", "ja-JP"), {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
/** `tag` marks the event happening now, or else the next one. `full` adds what only the events page has room for. */
function EventRow({
  event: e,
  now,
  tag,
  full,
}: {
  event: CalendarEvent;
  now: number;
  tag: boolean;
  full?: boolean;
}) {
  const { show, busy, attempt, changed, folders } = useApp(),
    title = e.title || T("(No title)", "（タイトルなし）"),
    over = e.end <= now,
    canBot = Boolean(e.join && meetLink(e.join)),
    projectLabel =
      e.folderId && folders
        ? folderPath(folders, e.folderId)
            .map((f) => f.name)
            .join(" / ")
        : "";
  return (
    <li className={`event ${tag ? "current" : ""} ${over ? "past" : ""}`}>
      <span className="hours">
        {clockAt(e.start)}
        {T(" – ", "～")}
        {clockAt(e.end)}
      </span>
      <div className="what">
        <p>
          {e.page ? (
            <a href={e.page} target="_blank" rel="noopener noreferrer">
              {title}
            </a>
          ) : (
            <b>{title}</b>
          )}
          {tag && <span className="pill">{e.start <= now ? T("Now", "進行中") : T("Next", "次の予定")}</span>}
          {projectLabel && <span className="project-pill">{projectLabel}</span>}
        </p>
        {e.service && <small>{e.service}</small>}
      </div>
      <div className="acts">
        {!over && e.join && (
          <a
            className={`button ${tag && !e.record ? "primary" : ""}`}
            href={e.join}
            target="_blank"
            rel="noopener noreferrer"
          >
            {T("Join", "参加")}
          </a>
        )}
        {!over && !e.record && canBot && (
          <button
            className="button"
            onClick={() =>
              void attempt(async () => {
                const id = await sendRecorder(e.join!, {
                  folder: e.folderId ?? null,
                  event: { id: e.id, title },
                });
                changed();
                go("/m/" + id);
              })
            }
          >
            {T("Send recorder", "レコーダーを送信")}
          </button>
        )}
        {e.record ? (
          <Link className="button" to={`/m/${e.record}`}>
            {T("Open record", "記録を開く")}
          </Link>
        ) : (
          !over && (
            <button
              type="button"
              className="button"
              disabled={busy}
              title={busy ? finishFirst() : undefined}
              onClick={() =>
                show(
                  <RecordDialog
                    folder={e.folderId ?? null}
                    event={{ id: e.id, title }}
                    sound={canShareSound && e.join ? "both" : "mic"}
                  />,
                )
              }
            >
              <Icon n="mic" />
              {T("Record", "録音")}
            </button>
          )
        )}
        {full && !over && !e.record && (
          <span
            className={`auto ${canBot ? "" : "off"}`}
            title={
              canBot
                ? T(
                    "Automatically send a self-hosted Google Meet runner when this event starts.",
                    "予定の開始時にセルフホストの Google Meet ランナーを自動送信します。",
                  )
                : T(
                    "Auto-join works with Google Meet links.",
                    "自動参加は Google Meet のリンクに対応しています。",
                  )
            }
          >
            {T("Auto-join", "自動参加")}
            <Toggle
              on={Boolean(e.autoJoin)}
              label={T(`Auto-join ${title}`, `「${title}」に自動参加`)}
              onChange={
                canBot
                  ? (on) =>
                      void attempt(
                        async () => {
                          await calendarApi.setAutoJoin(e.id, on, e.folderId ?? null);
                          kept.clear();
                        },
                        on
                          ? T("Auto-join enabled.", "自動参加をオンにしました。")
                          : T("Auto-join turned off.", "自動参加をオフにしました。"),
                      )
                  : undefined
              }
            />
          </span>
        )}
      </div>
    </li>
  );
}

const reminded = new Set<string>();
function useMeetingReminders(view: CalendarView | null, now: number) {
  const { say, show, busy } = useApp();
  useEffect(() => {
    if (!view || busy) return;
    for (const e of view.events) {
      if (e.record || e.ruleMode !== "remind" || reminded.has(e.id)) continue;
      const until = e.start - now;
      if (until > 120_000 || e.end <= now) continue;
      reminded.add(e.id);
      const title = e.title || T("Upcoming meeting", "まもなく開始の会議");
      say(
        until > 0
          ? T(`“${title}” starts in 1 minute.`, `「${title}」がまもなく始まります。`)
          : T(`“${title}” has started.`, `「${title}」が始まりました。`),
        false,
        {
          label: T("Record", "録音"),
          run: () =>
            show(
              <RecordDialog
                folder={e.folderId ?? null}
                event={{ id: e.id, title }}
                sound={canShareSound && e.join ? "both" : "mic"}
              />,
            ),
        },
      );
      if (typeof Notification !== "undefined" && Notification.permission === "granted")
        new Notification(title, {
          body: T("Open OpenMimi to record this meeting.", "OpenMimi を開いてこの会議を録音できます。"),
        });
    }
  }, [view, now, busy, say, show]);
}

const modeLabel = (mode: CalendarMode) =>
  ({
    bot: T("Auto-send Meet runner", "Meet ランナーを自動送信"),
    remind: T("1-min recording reminder", "開始1分前に録音リマインダー"),
    none: T("Route to project only", "プロジェクト振り分けのみ"),
  })[mode];

function RoutingRulesDialog({ initial }: { initial: CalendarRule[] }) {
  const { show, folders, attempt } = useApp(),
    [rules, setRules] = useState<CalendarRule[]>(initial),
    [pattern, setPattern] = useState(""),
    [folderId, setFolderId] = useState(""),
    [mode, setMode] = useState<CalendarMode>("remind"),
    [busy, setBusy] = useState(false);
  const reload = () => calendarApi.rules().then(setRules, () => undefined);
  const folderOptions = [
    ["", noProject()],
    ...inOrder(folders ?? [])
      .filter(({ f }) => f.level === 2)
      .map(
        ({ f }) =>
          [
            f.id,
            folderPath(folders!, f.id)
              .map((x) => x.name)
              .join(" / "),
          ] as const,
      ),
  ] as (readonly [string, string])[];
  const folderName = (id: string | null) =>
    id && folders
      ? folderPath(folders, id)
          .map((x) => x.name)
          .join(" / ") || T("Deleted folder", "削除されたフォルダ")
      : noProject();
  const canAdd = Boolean(pattern.trim()) && (Boolean(folderId) || mode !== "none") && !busy;
  const add = async () => {
    if (!canAdd) return;
    setBusy(true);
    const ok = await attempt(
      async () => {
        await calendarApi.addRule({ pattern: pattern.trim(), folderId: folderId || null, mode });
        kept.clear();
        await reload();
      },
      T("Calendar rule added.", "カレンダーの振り分けルールを追加しました。"),
    );
    if (ok) {
      setPattern("");
      setFolderId("");
    }
    setBusy(false);
  };
  return (
    <Dialog
      title={T("Calendar routing rules", "カレンダーの自動振り分けルール")}
      wide
      onClose={() => show(null)}
      onSubmit={() => void add()}
      actions={
        <button type="button" className="button" onClick={() => show(null)}>
          {T("Done", "閉じる")}
        </button>
      }
    >
      <div className="calendar-rules">
        <p className="hint">
          {T(
            "Match recurring calendar titles to a project so recordings inherit that project's vocabulary and knowledge automatically.",
            "予定のタイトルに含まれる語句でプロジェクトを自動選択し、用語集やナレッジを録音時から適用します。",
          )}
        </p>
        <div className="rule-form">
          <label className="field">
            <span>{T("Event title contains", "予定のタイトルに含まれる文字")}</span>
            <input
              value={pattern}
              maxLength={120}
              placeholder={T("e.g. Weekly sync, Client A", "例：定例MTG、クライアントA")}
              onChange={(e) => setPattern(e.target.value)}
            />
          </label>
          <div className="pair">
            <label className="field">
              <span>{T("Project or folder", "プロジェクト・フォルダ")}</span>
              <Select value={folderId} options={folderOptions} onChange={setFolderId} />
            </label>
            <label className="field">
              <span>{T("When it starts", "開始時の動作")}</span>
              <Select<CalendarMode>
                value={mode}
                options={[
                  ["remind", modeLabel("remind")],
                  ["bot", modeLabel("bot")],
                  ["none", modeLabel("none")],
                ]}
                onChange={setMode}
              />
            </label>
          </div>
          <button className="button primary" disabled={!canAdd}>
            <Icon n="plus" size={14} />
            {T("Add rule", "ルールを追加")}
          </button>
        </div>
        {rules.length > 0 && (
          <ul className="rule-list">
            {rules.map((r) => (
              <li key={r.id}>
                <div>
                  <b>{r.pattern}</b>
                  <small>
                    {folderName(r.folderId)} · {modeLabel(r.mode)}
                  </small>
                </div>
                <IconButton
                  icon="trash"
                  size={16}
                  label={T(`Delete rule ${r.pattern}`, `「${r.pattern}」のルールを削除`)}
                  onClick={() =>
                    void attempt(
                      async () => {
                        await calendarApi.removeRule(r.id);
                        kept.clear();
                        await reload();
                      },
                      T("Rule deleted.", "ルールを削除しました。"),
                    )
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
/** What began last of everything happening now, so that a block over the whole day does not hide the meeting in it. Otherwise what comes next. */
const currentOf = (events: CalendarEvent[], now: number) =>
  (events.findLast((e) => e.start <= now && e.end > now) ?? events.find((e) => e.start > now))?.id;
function EventList({
  events,
  now,
  current,
  full,
}: {
  events: CalendarEvent[];
  now: number;
  current?: string;
  full?: boolean;
}) {
  return (
    <ul className="event-list">
      {events.map((e) => (
        <EventRow key={e.id} event={e} now={now} tag={e.id === current} full={full} />
      ))}
    </ul>
  );
}
/** By local day. What began before today is under today. */
function byDay(events: CalendarEvent[], now: number) {
  const today = new Date(now).setHours(0, 0, 0, 0),
    tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const name = (day: number) =>
    day === today
      ? T("Today", "今日")
      : day === tomorrow.getTime()
        ? T("Tomorrow", "明日")
        : new Date(day).toLocaleDateString(T("en-US", "ja-JP"), {
            weekday: "long",
            month: "short",
            day: "numeric",
          });
  const days = new Map<number, CalendarEvent[]>();
  for (const e of events) {
    const day = Math.max(today, new Date(e.start).setHours(0, 0, 0, 0));
    days.set(day, [...(days.get(day) ?? []), e]);
  }
  return [...days].map(([day, list]) => ({ day, name: name(day), list }));
}

/** Picks which of the account's calendars are shown. `list` is what the server answered, if it has been asked already. */
function ChooseCalendars({ provider, list }: { provider: CalendarProvider; list?: CalendarChoice[] }) {
  const { show, attempt } = useApp(),
    [all, setAll] = useState<CalendarChoice[] | null | undefined>(list),
    [problem, setProblem] = useState("");
  const load = useCallback(() => {
    setProblem("");
    calendarApi.calendars(provider).then(setAll, (e) => setProblem(message(e)));
  }, [provider]);
  useEffect(() => {
    if (!list) load();
  }, [list, load]);
  const chosen = all?.filter((c) => c.on) ?? [],
    many = chosen.length > MAX_CHOSEN;
  const save = () => {
    show(null);
    void attempt(
      async () => {
        await calendarApi.chooseCalendars(
          provider,
          chosen.map((c) => c.id),
        );
        kept.clear();
      },
      T("Saved.", "保存しました。"),
    );
  };
  return (
    <Dialog
      title={T("Choose calendars", "カレンダーを選択")}
      onClose={() => show(null)}
      onSubmit={() => {
        if (chosen.length && !many) save();
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          {all === null ? (
            <Connect provider={provider} label={T("Connect again", "再接続")} primary />
          ) : (
            <button className="button primary" disabled={!chosen.length || many}>
              {T("Save", "保存")}
            </button>
          )}
        </>
      }
    >
      {problem ? (
        <Problem text={problem}>
          <button type="button" className="button" onClick={load}>
            {T("Try again", "再試行")}
          </button>
        </Problem>
      ) : all === undefined ? (
        <Loading />
      ) : all === null ? (
        <p>
          {T(
            `Connect ${calendarName(provider)} again and allow access to your list of calendars. Then you can choose which ones to show.`,
            `${calendarName(provider)}を再接続して、カレンダーの一覧へのアクセスを許可してください。その後、表示するカレンダーを選択できます。`,
          )}
        </p>
      ) : (
        <>
          <p className="hint">
            {T(
              "Events from these calendars appear in OpenMimi. Only you can see them.",
              "選択したカレンダーの予定が OpenMimi に表示されます。予定が見えるのは自分だけです。",
            )}
          </p>
          <div className="choices">
            {all.map((c) => (
              <label key={c.id} className="check">
                <input
                  type="checkbox"
                  checked={c.on}
                  onChange={(e) =>
                    setAll(all.map((x) => (x.id === c.id ? { ...x, on: e.target.checked } : x)))
                  }
                />
                <span>
                  {c.name}
                  {c.main && <small>{T("Main calendar", "メインのカレンダー")}</small>}
                </span>
              </label>
            ))}
          </div>
          {many && (
            <p className="hint" role="alert">
              {T(`Choose up to ${MAX_CHOSEN} calendars.`, `選択できるカレンダーは${MAX_CHOSEN}個までです。`)}
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}

const outcomeText: Record<Outcome, (name: string) => string> = {
  connected: (n) => T(`${n} is connected.`, `${n}を接続しました。`),
  denied: (n) =>
    T(
      `${n} was not connected, because access was not allowed.`,
      `アクセスが許可されなかったため、${n}は接続されませんでした。`,
    ),
  incomplete: (n) =>
    T(
      `${n} was not connected. Connect again and allow access to your calendar.`,
      `${n}は接続されませんでした。もう一度接続して、カレンダーへのアクセスを許可してください。`,
    ),
  failed: (n) =>
    T(`${n} could not be connected. Try again.`, `${n}を接続できませんでした。もう一度お試しください。`),
};
/** Says once how connecting went, as told by the address the provider sent the browser back to, and offers the calendars if there is a choice. */
function useOutcome() {
  const { say, show } = useApp();
  useEffect(() => {
    const query = new URLSearchParams(location.search),
      outcome = OUTCOMES.find((o) => o === query.get("calendar")),
      provider = query.get("with");
    if (!outcome || !isCalendar(provider)) return;
    say(outcomeText[outcome](calendarName(provider)), outcome !== "connected");
    go(location.pathname, true);
    // The main calendar is shown meanwhile, so there is nothing to report if this fails.
    if (outcome === "connected")
      calendarApi.calendars(provider).then(
        (list) => {
          if (list && list.length > 1 && location.pathname === "/events")
            show(<ChooseCalendars provider={provider} list={list} />);
        },
        () => undefined,
      );
  }, [say, show]);
}
const useTitle = (title: string) =>
  useEffect(() => {
    document.title = `${title} · OpenMimi`;
  }, [title]);
const Loading = () => (
  <p className="hint" role="status">
    <span className="spin" aria-hidden="true" /> {T("Loading", "読み込み中")}
  </p>
);

export function EventsPage() {
  const { session, show } = useApp(),
    { view, problem, now, retry } = useCalendar(CALENDAR_DAYS),
    title = T("Upcoming events", "今後の予定");
  useTitle(title);
  useOutcome();
  useMeetingReminders(view, now);
  const body = () => {
    if (!session.accounts)
      return (
        <Empty
          art="calendar"
          title={T("Calendars need personal accounts", "カレンダーには個人アカウントが必要です")}
        >
          {needsAccounts()}
        </Empty>
      );
    if (!session.calendars.length)
      return (
        <Empty
          art="calendar"
          title={T(
            "Calendars are not set up on this server",
            "このサーバーではカレンダーが設定されていません",
          )}
          action={
            <a className="button" href={README} target="_blank" rel="noopener noreferrer">
              {T("Setup steps", "設定手順")}
            </a>
          }
        >
          {T(
            `Add ${settingsFor("google")}, or ${settingsFor("microsoft")}, on the server.`,
            `サーバーに ${settingsFor("google")}、または ${settingsFor("microsoft")} を追加してください。`,
          )}
        </Empty>
      );
    if (!view) return problem ? <Troubles view={view} problem={problem} retry={retry} /> : <Loading />;
    if (!view.accounts.length)
      return (
        <Empty
          art="calendar"
          title={T("Record calendar meetings", "カレンダーの会議を録音")}
          action={
            <div className="connects">
              {session.calendars.map((p) => (
                <Connect key={p} provider={p} label={connectLabel(p)} primary />
              ))}
            </div>
          }
        >
          {T(
            "Connect your calendar to see your meetings here, join them and record them. Only you can see your events.",
            "カレンダーを接続すると、ここに予定が表示され、参加や録音ができます。予定が見えるのは自分だけです。",
          )}
        </Empty>
      );
    return (
      <>
        <Troubles view={view} problem={problem} retry={retry} />
        {byDay(view.events, now).map((d) => (
          <section key={d.day}>
            <h2>{d.name}</h2>
            <EventList events={d.list} now={now} current={currentOf(view.events, now)} full />
          </section>
        ))}
        {!view.events.length && view.accounts.some((a) => a.state === "ok") && (
          <Empty art="calendar" title={T("Nothing coming up", "今後の予定はありません")}>
            {T(
              `Events in the next ${CALENDAR_DAYS} days appear here. All-day events are left out.`,
              `今後${CALENDAR_DAYS}日間の予定がここに表示されます。終日の予定は表示されません。`,
            )}
          </Empty>
        )}
      </>
    );
  };
  return (
    <div className="card agenda">
      <header>
        <h1>{title}</h1>
        {view && view.accounts.length > 0 && (
          <div className="acts">
            <button
              type="button"
              className="button"
              onClick={() => show(<RoutingRulesDialog initial={view.rules ?? []} />)}
            >
              <Icon n="bolt" size={14} />
              {T("Routing rules", "自動振り分け")}
              {(view.rules?.length ?? 0) > 0 && ` (${view.rules!.length})`}
            </button>
            <Link className="button" to="/integrations">
              {T("Manage calendars", "カレンダーを管理")}
            </Link>
          </div>
        )}
      </header>
      {body()}
    </div>
  );
}

/** Today's events on the homepage. */
export function TodaysEvents() {
  const { session } = useApp(),
    { view, problem, now, retry } = useCalendar(1),
    on = session.accounts && session.calendars.length > 0;
  useMeetingReminders(view, now);
  const invite = (text: string, action?: React.ReactNode) => (
    <div className="invite">
      <Icon n="calendar" size={28} />
      <b>{T("Record calendar meetings", "カレンダーの会議を録音")}</b>
      <p>{text}</p>
      {action}
    </div>
  );
  return (
    <section className={`today ${on ? "" : "off"}`}>
      <h2>
        <Link to="/events">{T("Today’s Events", "今日の予定")}</Link>
      </h2>
      {!session.accounts ? (
        invite(needsAccounts())
      ) : !on ? (
        invite(
          T("Calendars are not set up on this server.", "このサーバーではカレンダーが設定されていません。"),
        )
      ) : !view ? (
        problem ? (
          <Troubles view={view} problem={problem} retry={retry} />
        ) : (
          <Loading />
        )
      ) : !view.accounts.length ? (
        invite(
          T(
            "Connect your calendar to see today’s meetings here.",
            "カレンダーを接続すると、今日の予定がここに表示されます。",
          ),
          <div className="connects">
            {session.calendars.map((p) => (
              <Connect key={p} provider={p} label={connectLabel(p)} />
            ))}
          </div>,
        )
      ) : (
        <>
          <Troubles view={view} problem={problem} retry={retry} />
          {view.events.length ? (
            <EventList events={view.events} now={now} current={currentOf(view.events, now)} />
          ) : (
            view.accounts.some((a) => a.state === "ok") && (
              <p className="hint">{T("No events today.", "今日の予定はありません。")}</p>
            )
          )}
          <Link to="/events" className="link">
            {T("Upcoming events", "今後の予定")}
          </Link>
        </>
      )}
    </section>
  );
}

export function IntegrationsPage() {
  const { session, show, attempt } = useApp(),
    { view, problem, retry } = useCalendar(CALENDAR_DAYS),
    title = T("Integrations & Apps", "連携とアプリ");
  useTitle(title);
  const disconnect = (p: CalendarProvider) =>
    show(
      <Confirm
        title={T(`Disconnect ${calendarName(p)}?`, `${calendarName(p)}の接続を解除しますか？`)}
        action={T("Disconnect", "接続を解除")}
        onYes={() =>
          void attempt(
            async () => {
              await calendarApi.disconnectCalendar(p);
              kept.clear();
            },
            T("Disconnected.", "接続を解除しました。"),
          )
        }
      >
        {T(
          "Its events no longer appear in OpenMimi. Your records stay.",
          "予定は OpenMimi に表示されなくなります。記録は残ります。",
        )}
      </Confirm>,
    );
  const calendarRow = (p: CalendarProvider) => {
    const why = !session.accounts
      ? needsAccounts()
      : !session.calendars.includes(p)
        ? T("Not set up on this server.", "このサーバーでは設定されていません。")
        : "";
    if (why)
      return (
        <Row
          key={p}
          name={calendarName(p)}
          off
          why={why}
          hint={
            session.accounts ? (
              <>
                {T(`Needs ${settingsFor(p)} on the server.`, `サーバーに ${settingsFor(p)} が必要です。`)}{" "}
                <a className="link" href={README} target="_blank" rel="noopener noreferrer">
                  {T("Setup steps", "設定手順")}
                </a>
              </>
            ) : (
              why
            )
          }
        >
          <Off className="button" label={T("Connect", "接続")} why={why}>
            {T("Connect", "接続")}
          </Off>
        </Row>
      );
    const a = view?.accounts.find((x) => x.provider === p);
    return (
      <Row
        key={p}
        name={calendarName(p)}
        hint={
          !a ? (
            T("See your meetings, join them and record them.", "予定を表示して、参加や録音ができます。")
          ) : (
            <>
              {a.email}
              {a.state === "expired"
                ? T(" · Access has expired.", " ・ アクセスの有効期限が切れています。")
                : a.state === "unreachable"
                  ? T(" · Could not be reached.", " ・ 接続できませんでした。")
                  : ""}
            </>
          )
        }
      >
        {!view ? (
          !problem && <span className="spin" role="status" aria-label={T("Loading", "読み込み中")} />
        ) : !a ? (
          <Connect provider={p} label={T("Connect", "接続")} />
        ) : (
          <span className="picture">
            {a.state !== "expired" && (
              <button type="button" className="button" onClick={() => show(<ChooseCalendars provider={p} />)}>
                {T("Choose calendars", "カレンダーを選択")}
              </button>
            )}
            <button type="button" className="button plain" onClick={() => disconnect(p)}>
              {T("Disconnect", "接続を解除")}
            </button>
            {a.state === "expired" && <Connect provider={p} label={T("Connect again", "再接続")} />}
          </span>
        )}
      </Row>
    );
  };
  return (
    <div className="card agenda apps">
      <header>
        <h1>{title}</h1>
      </header>
      {problem && <Troubles view={null} problem={problem} retry={retry} />}
      {(Object.keys(CALENDARS) as CalendarProvider[]).map(calendarRow)}
      <Row
        name={T("Recorders", "レコーダー")}
        hint={T(
          "Sync recordings or import files from a device.",
          "録音を同期したり、端末からファイルを取り込んだりできます。",
        )}
      >
        <Link className="button" to="/recorders">
          {T("View recorders", "レコーダーを見る")}
        </Link>
      </Row>
      <Assistants />
      {session.admin && <Discord />}
      {["Slack", "Notion", "Google Drive", "Zapier"].map((name) => (
        <Row key={name} name={name} off>
          <Off className="button" label={T("Connect", "接続")}>
            {T("Connect", "接続")}
          </Off>
        </Row>
      ))}
    </div>
  );
}
