import type { CalendarChoice, CalendarProvider, CalendarView } from "../../shared/calendar";
import { call, read } from "./transport";

export const calendarApi = {
  /** The server waits for each provider, so this may take longer than other reads. */
  calendar: (from: number, to: number) => read<CalendarView>(`/calendar?from=${from}&to=${to}`, 25_000),
  /** Where to go to allow access to a calendar. */
  connectCalendar: async (provider: CalendarProvider) =>
    ((await (await call(`/calendar/${provider}/connect`, "POST")).json()) as { url: string }).url,
  /** The calendars in a connected account. null when it has to be connected again to see them. */
  calendars: (provider: CalendarProvider) =>
    read<CalendarChoice[] | null>(`/calendar/${provider}/calendars`, 25_000),
  chooseCalendars: (provider: CalendarProvider, ids: string[]) =>
    call(`/calendar/${provider}/calendars`, "PUT", { ids }),
  disconnectCalendar: (provider: CalendarProvider) => call(`/calendar/${provider}`, "DELETE"),
};
