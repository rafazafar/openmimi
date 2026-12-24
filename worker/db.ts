import type { Insight } from "../shared/insights";
import { readSummary } from "../shared/minutes";
import type { Meeting, Segment, Usage } from "../shared/types";
import { oneMeeting, type Reach } from "./access";
import { getNotes } from "./notes";
import { getTranslations } from "./words";

export const audioKey = (id: string) => `${id}/audio`;
export const rawKey = (id: string, run: string) => `${id}/transcript-${run}.json`;

export const getSegments = async (db: D1Database, id: string) =>
  (await db.prepare("SELECT idx, speaker, start, end, text FROM segments WHERE meeting_id = ? ORDER BY idx").bind(id).all<Segment>()).results;

export const getSpeakers = async (db: D1Database, id: string): Promise<Record<string, string>> =>
  Object.fromEntries((await db.prepare("SELECT id, name FROM speakers WHERE meeting_id = ?").bind(id).all<{ id: string; name: string }>()).results.map((r) => [r.id, r.name]));

/** What is in the trash is not counted as a record, but still takes up space. */
export const getUsage = async (db: D1Database) =>
  (await db.prepare("SELECT count(*) FILTER (WHERE deleted_at IS NULL) AS meetings, COALESCE(sum(duration), 0) AS seconds, COALESCE(sum(size), 0) AS bytes FROM meetings WHERE status <> 'uploading'").first<Usage>())!;

export async function getMeeting(db: D1Database, r: Reach, id: string): Promise<Meeting | null> {
  const [row, segments, speakers, notes, translations] = await Promise.all([
    oneMeeting<{ error: string | null; versions: string; summary: string | null; insights: string | null; rev: number; edited: number; template: string | null; minutesLanguage: string | null; link: string | null; stored: number; importedTranscript: number; timed: number }>(db, r, id, ", m.error, m.summary_versions AS versions, m.summary, m.insights, m.summary_rev AS rev, m.summary_edited AS edited, m.template, m.minutes_language AS minutesLanguage, m.source_url AS link, m.size > 0 AS stored, (SELECT imported_transcript FROM recorder_items WHERE meeting_id=m.id) AS importedTranscript, (SELECT timed FROM recorder_items WHERE meeting_id=m.id) AS timed"),
    getSegments(db, id), getSpeakers(db, id), getNotes(db, id), getTranslations(db, id),
  ]);
  return row && { ...row, importedTranscript: !!row.importedTranscript, timed: row.timed !== 0, versions: JSON.parse(row.versions), summary: readSummary(row.summary), edited: Boolean(row.edited), stored: Boolean(row.stored), insights: row.insights ? (JSON.parse(row.insights) as Insight[]) : null, segments, speakers, notes, translations };
}
