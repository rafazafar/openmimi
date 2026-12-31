import { useTitle } from "./useTitle";
import { Loading } from "./AsyncState";
import { Assistants } from "./Assistants";
import { Discord } from "./Discord";
import { CALENDAR_DAYS, type CalendarProvider, CALENDARS } from "../shared/calendar";
import { calendarApi } from "./api/calendar";
import { Confirm } from "./Confirm";
import { needsAccounts } from "./people";
import { T } from "./prefs";
import { Row } from "./SettingsControls";
import { useApp } from "./store";
import { Empty, Icon, Link, Off } from "./ui";
import { useCalendar, useCalendarChange } from "./calendar/useCalendar";
import {
  useOutcome,
  Troubles,
  Connect,
  connectLabel,
  calendarName,
  ChooseCalendars,
} from "./calendar/Connections";
import { useMeetingReminders } from "./calendar/useMeetingReminders";
import { byDay, EventList, currentOf } from "./calendar/Events";
import { RoutingRulesDialog } from "./calendar/RoutingRulesDialog";

const README = "https://github.com/rafazafar/openmimi#calendars";
const settingsFor = (p: CalendarProvider) =>
  `${p.toUpperCase()}_CLIENT_ID${T(" and ", " と ")}${p.toUpperCase()}_CLIENT_SECRET`;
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
    if (!view)
      return problem ? <Troubles view={view} problem={problem} retry={retry} /> : <Loading spinner />;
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

export function IntegrationsPage() {
  const { session, show } = useApp(),
    changeCalendar = useCalendarChange(),
    { view, problem, retry } = useCalendar(CALENDAR_DAYS),
    title = T("Integrations & Apps", "連携とアプリ");
  useTitle(title);
  const disconnect = (p: CalendarProvider) =>
    show(
      <Confirm
        title={T(`Disconnect ${calendarName(p)}?`, `${calendarName(p)}の接続を解除しますか？`)}
        action={T("Disconnect", "接続を解除")}
        onYes={() =>
          void changeCalendar(
            () => calendarApi.disconnectCalendar(p),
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
