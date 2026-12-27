import type { Insight } from "../../shared/insights";
import { readSummary } from "../../shared/minutes";
import type { Meeting } from "../../shared/meetings";
import { oneMeeting, type Reach } from "../access";
import { getNotes } from "./notes";
import { getTranslations } from "./translations";

import { getSegments, getSpeakers } from "../db";

type MeetingDetails = {
  error: string | null;
  retryMeetUrl: string | null;
  versions: string;
  summary: string | null;
  insights: string | null;
  rev: number;
  edited: number;
  template: string | null;
  minutesLanguage: string | null;
  link: string | null;
  stored: number;
  importedTranscript: number | null;
  timed: number | null;
};
const DETAIL_COLUMNS = `,
  m.error,
  CASE WHEN m.owner_id=?1 AND m.status='failed' AND m.deleted_at IS NULL THEN
    (SELECT call->>'url' FROM jobs WHERE id=m.id AND owner=?1 AND service='meet' AND state IN ('failed','cancelled'))
  END AS retryMeetUrl,
  m.summary_versions AS versions,
  m.summary,
  m.insights,
  m.summary_rev AS rev,
  m.summary_edited AS edited,
  m.template,
  m.minutes_language AS minutesLanguage,
  m.source_url AS link,
  m.size > 0 AS stored,
  (SELECT imported_transcript FROM recorder_items WHERE meeting_id=m.id) AS importedTranscript,
  (SELECT timed FROM recorder_items WHERE meeting_id=m.id) AS timed`;

export async function getMeeting(db: D1Database, r: Reach, id: string): Promise<Meeting | null> {
  const [row, segments, speakers, notes, translations] = await Promise.all([
    oneMeeting<MeetingDetails>(db, r, id, DETAIL_COLUMNS),
    getSegments(db, id),
    getSpeakers(db, id),
    getNotes(db, id),
    getTranslations(db, id),
  ]);
  return (
    row && {
      ...row,
      importedTranscript: !!row.importedTranscript,
      timed: row.timed !== 0,
      versions: JSON.parse(row.versions),
      summary: readSummary(row.summary),
      edited: Boolean(row.edited),
      stored: Boolean(row.stored),
      insights: row.insights ? (JSON.parse(row.insights) as Insight[]) : null,
      segments,
      speakers,
      notes,
      translations,
    }
  );
}
