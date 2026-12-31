import { useCachedResource } from "../useResource";
import { useCallback, useEffect, useRef, useState } from "react";
import { calendarApi } from "../api/calendar";
import { useApp } from "../store";

/** Clear saved periods only after the server accepts the change. */
export function useCalendarChange(afterSave?: () => Promise<void>) {
  const { attempt, views } = useApp();
  return (save: () => Promise<unknown>, done: string) =>
    attempt(async () => {
      await save();
      views.calendars.clear();
      await afterSave?.();
    }, done);
}

/** The events from the start of today. Asks again when something changes and when the window gets the focus back. */
export function useCalendar(days: number) {
  const { session, version, views } = useApp(),
    on = session.signedIn && session.accounts && session.calendars.length > 0;
  const [now, setNow] = useState(() => Date.now()),
    from = new Date(now).setHours(0, 0, 0, 0),
    key = `${days}/${from}`;
  const at = useRef(0);
  const load = useCallback(async () => {
    const to = new Date(from);
    to.setDate(to.getDate() + days);
    at.current = Date.now();
    return calendarApi.calendar(from, to.getTime());
  }, [from, days]);
  const {
    data: view,
    error: problem,
    reload,
  } = useCachedResource(load, { cache: views.calendars, key, version, enabled: on });
  useEffect(() => {
    if (!on) return;
    const again = () => {
      if (Date.now() - at.current > 60_000) reload();
    };
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, [reload, on]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return { view, problem, now, retry: reload };
}
