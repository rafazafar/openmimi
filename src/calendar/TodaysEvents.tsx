import { Loading } from "../AsyncState";
import { needsAccounts } from "../people";
import { T } from "../prefs";
import { useApp } from "../store";
import { Icon, Link } from "../ui";
import { useCalendar } from "./useCalendar";
import { Troubles, Connect, connectLabel } from "./Connections";
import { useMeetingReminders } from "./useMeetingReminders";
import { EventList, currentOf } from "./Events";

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
          <Loading spinner />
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
