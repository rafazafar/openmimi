import { useResource } from "../useResource";
import { Loading, ErrorNotice, Failed } from "../AsyncState";
import { useCallback, useEffect, useState } from "react";
import {
  type CalendarChoice,
  type CalendarProvider,
  CALENDARS,
  type CalendarView,
  isCalendar,
  MAX_CHOSEN,
  type Outcome,
  OUTCOMES,
} from "../../shared/calendar";
import { calendarApi } from "../api/calendar";
import { finishFirst, message, T } from "../prefs";
import { useApp } from "../store";
import { Dialog, go } from "../ui";
import { useCalendarChange } from "./useCalendar";

export const calendarName = (p: CalendarProvider) =>
  T(CALENDARS[p], { google: "Google カレンダー", microsoft: "Outlook カレンダー" }[p]);
/** Goes to the provider to allow access, and comes back to the events. */
export function Connect({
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
export const connectLabel = (p: CalendarProvider) =>
  T(`Connect ${calendarName(p)}`, `${calendarName(p)}を接続`);

/** Whatever is wrong with reading the calendars, each with the way out. */
export function Troubles({
  view,
  problem,
  retry,
}: {
  view: CalendarView | null;
  problem: string;
  retry: () => void;
}) {
  return (
    <>
      {problem && <Failed text={problem} retry={retry} />}
      {view?.accounts.map((a) =>
        a.state === "expired" ? (
          <ErrorNotice
            key={a.provider}
            text={T(
              `Access to ${calendarName(a.provider)} has expired.`,
              `${calendarName(a.provider)}へのアクセスの有効期限が切れました。`,
            )}
          >
            <Connect provider={a.provider} label={T("Connect again", "再接続")} />
          </ErrorNotice>
        ) : (
          a.state === "unreachable" && (
            <Failed
              key={a.provider}
              text={T(
                `${calendarName(a.provider)} could not be reached.`,
                `${calendarName(a.provider)}に接続できませんでした。`,
              )}
              retry={retry}
            />
          )
        ),
      )}
    </>
  );
}

/** Picks which of the account's calendars are shown. `list` is what the server answered, if it has been asked already. */
export function ChooseCalendars({ provider, list }: { provider: CalendarProvider; list?: CalendarChoice[] }) {
  const { show } = useApp();
  const changeCalendar = useCalendarChange();
  const load = useCallback(async () => list ?? calendarApi.calendars(provider), [provider, list]);
  const { data: all, setData: setAll, loading, error: problem, reload } = useResource(load);
  const reconnect = !loading && !problem && all === null;
  const chosen = all?.filter((c) => c.on) ?? [],
    many = chosen.length > MAX_CHOSEN;
  const save = () => {
    show(null);
    void changeCalendar(
      () =>
        calendarApi.chooseCalendars(
          provider,
          chosen.map((c) => c.id),
        ),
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
          {reconnect ? (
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
        <Failed text={problem} retry={reload} />
      ) : loading ? (
        <Loading spinner />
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
export function useOutcome() {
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
