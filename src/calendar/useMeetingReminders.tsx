import { useEffect } from "react";
import type { CalendarView } from "../../shared/calendar";
import { T } from "../prefs";
import { useApp } from "../store";
import { EventRecording } from "./Events";

const reminded = new Set<string>();
export function useMeetingReminders(view: CalendarView | null, now: number) {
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
          run: () => show(<EventRecording event={e} title={title} />),
        },
      );
      if (typeof Notification !== "undefined" && Notification.permission === "granted")
        new Notification(title, {
          body: T("Open OpenMimi to record this meeting.", "OpenMimi を開いてこの会議を録音できます。"),
        });
    }
  }, [view, now, busy, say, show]);
}
