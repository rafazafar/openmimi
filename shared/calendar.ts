export const CALENDARS = { google: "Google Calendar", microsoft: "Outlook Calendar" } as const;
export type CalendarProvider = keyof typeof CALENDARS;
export const isCalendar = (v: unknown): v is CalendarProvider =>
  typeof v === "string" && Object.hasOwn(CALENDARS, v);

export const CALENDAR_MODES = ["none", "remind", "bot"] as const;
export type CalendarMode = (typeof CALENDAR_MODES)[number];
export const MAX_CALENDAR_RULES = 50;

export type CalendarRule = {
  id: string;
  /** Case-insensitive substring matched against calendar event titles. */
  pattern: string;
  folderId: string | null;
  template: string | null;
  mode: CalendarMode;
  createdAt: number;
};

export function matchCalendarRule(title: string, rules: CalendarRule[]): CalendarRule | null {
  const lower = title.toLowerCase();
  if (!lower) return null;
  return rules.find((r) => r.pattern && lower.includes(r.pattern.toLowerCase())) ?? null;
}

export type CalendarEvent = {
  /** `provider:id` */
  id: string;
  title: string;
  /** Milliseconds, as is `end`. */ start: number;
  end: number;
  join: string | null;
  service: string | null;
  /** The event in the calendar itself. */ page: string | null;
  /** My latest recording of it. */ record: string | null;
  /** Matched project or folder for auto-routing recordings. */ folderId?: string | null;
  /** Matched default minutes template. */ template?: string | null;
  /** Whether a self-hosted runner bot should auto-join this event. */ autoJoin?: boolean;
  /** Matched rule mode (for pre-meeting reminder nudges). */ ruleMode?: CalendarMode | null;
};
export type CalendarAccount = {
  provider: CalendarProvider;
  email: string;
  state: "ok" | "expired" | "unreachable";
};
export type CalendarView = { accounts: CalendarAccount[]; events: CalendarEvent[]; rules?: CalendarRule[] };
/** One calendar in a connected account. */
export type CalendarChoice = {
  id: string;
  name: string;
  main: boolean;
  /** Its events are shown. */ on: boolean;
};
/** Each one is a separate request, every time the events are read. */
export const MAX_CHOSEN = 20;
export const CALENDAR_DAYS = 14;
/** What the callback reports back in ?calendar= */
export const OUTCOMES = ["connected", "denied", "incomplete", "failed"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Anyone can send an invitation, so only https links are ever offered. */
export function safeLink(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}
const SERVICES = [
  ["meet.google.com", "Google Meet"],
  ["zoom.us", "Zoom"],
  ["teams.microsoft.com", "Microsoft Teams"],
  ["teams.live.com", "Microsoft Teams"],
  ["teams.cloud.microsoft", "Microsoft Teams"],
  ["webex.com", "Webex"],
] as const;
export function serviceOf(link: string): string | null {
  const url = safeLink(link),
    host = url && new URL(url).hostname;
  return (host && SERVICES.find(([h]) => host === h || host.endsWith(`.${h}`))?.[1]) || null;
}
/** The first link to a call in any of the texts, which may be HTML. */
export function findCall(texts: (string | null | undefined)[]): string | null {
  for (const text of texts)
    for (const [found] of (text ?? "").matchAll(/https:\/\/[^\s"'<>]+/gi)) {
      const link = safeLink(
        found
          .split(/&(?:lt|gt|quot|nbsp|#\d+);/)[0]!
          .replaceAll("&amp;", "&")
          .replace(/[.,;:!?)\]}]+$/, ""),
      );
      if (link && serviceOf(link)) return link;
    }
  return null;
}
