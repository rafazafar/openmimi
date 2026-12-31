import { sendRecorder } from "../Runners";
import { meetLink } from "../../shared/runner";
import type { CalendarEvent } from "../../shared/calendar";
import { folderPath } from "../../shared/library";
import { calendarApi } from "../api/calendar";
import { RecordDialog } from "../recording/RecordDialog";
import { T, finishFirst } from "../prefs";
import { canShareSound } from "../recorder";
import { Toggle } from "../SettingsControls";
import { useApp } from "../store";
import { go, Icon, Link } from "../ui";
import { useCalendarChange } from "./useCalendar";

const clockAt = (ms: number) =>
  new Date(ms).toLocaleTimeString(T("en-US", "ja-JP"), {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
export function EventRecording({ event, title }: { event: CalendarEvent; title: string }) {
  return (
    <RecordDialog
      folder={event.folderId ?? null}
      event={{ id: event.id, title }}
      sound={canShareSound && event.join ? "both" : "mic"}
    />
  );
}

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
    changeCalendar = useCalendarChange(),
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
              onClick={() => show(<EventRecording event={e} title={title} />)}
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
                      void changeCalendar(
                        () => calendarApi.setAutoJoin(e.id, on, e.folderId ?? null),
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
/** What began last of everything happening now, so that a block over the whole day does not hide the meeting in it. Otherwise what comes next. */
export const currentOf = (events: CalendarEvent[], now: number) =>
  (events.findLast((e) => e.start <= now && e.end > now) ?? events.find((e) => e.start > now))?.id;
export function EventList({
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
export function byDay(events: CalendarEvent[], now: number) {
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
