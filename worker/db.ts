import type { Language, Meeting, MeetingListItem, Segment, Status, Summary } from "../shared/types";

export const audioKey = (id: string) => `${id}/audio`;
export const rawKey = (id: string, run: string) => `${id}/transcript-${run}.json`;

const NAME = "COALESCE(title, summary->>'title', filename)";

export async function listMeetings(db: D1Database, q: string): Promise<MeetingListItem[]> {
  const cols = `id, ${NAME} AS name, status, duration, created_at AS createdAt`;
  // instr, not LIKE: D1 caps LIKE patterns at 50 bytes, which is only 16 Japanese characters.
  if (!q) return (await db.prepare(`SELECT ${cols}, NULL AS match FROM meetings ORDER BY created_at DESC LIMIT 500`).all<MeetingListItem>()).results;
  return (await db.prepare(
    `SELECT * FROM (SELECT ${cols}, (SELECT text FROM segments WHERE meeting_id = meetings.id AND instr(lower(text), ?1) ORDER BY idx LIMIT 1) AS match FROM meetings)
     WHERE match IS NOT NULL OR instr(lower(name), ?1) ORDER BY createdAt DESC LIMIT 100`).bind(q.replace(/[A-Z]/g, (c) => c.toLowerCase())).all<MeetingListItem>()).results;
}

export const getSegments = async (db: D1Database, id: string) =>
  (await db.prepare("SELECT idx, speaker, start, end, text FROM segments WHERE meeting_id = ? ORDER BY idx").bind(id).all<Segment>()).results;

export const getSpeakers = async (db: D1Database, id: string): Promise<Record<string, string>> =>
  Object.fromEntries((await db.prepare("SELECT id, name FROM speakers WHERE meeting_id = ?").bind(id).all<{ id: string; name: string }>()).results.map((r) => [r.id, r.name]));

type Row = { id: string; name: string; status: Status; duration: number | null; createdAt: number; language: Language; error: string | null; contentType: string; summary: string | null };

export async function getMeeting(db: D1Database, id: string): Promise<Meeting | null> {
  const [row, segments, speakers] = await Promise.all([
    db.prepare(`SELECT id, ${NAME} AS name, status, duration, created_at AS createdAt, language, error, content_type AS contentType, summary FROM meetings WHERE id = ?`).bind(id).first<Row>(),
    getSegments(db, id), getSpeakers(db, id),
  ]);
  return row && { ...row, summary: row.summary ? (JSON.parse(row.summary) as Summary) : null, segments, speakers };
}
