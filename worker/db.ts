import type { Folder, Meeting, MeetingListItem, Segment, Summary, Usage } from "../shared/types";

export const audioKey = (id: string) => `${id}/audio`;
export const rawKey = (id: string, run: string) => `${id}/transcript-${run}.json`;

const NAME = "COALESCE(title, summary->>'title', filename)";
const COLS = `id, ${NAME} AS name, status, duration, created_at AS createdAt, folder_id AS folderId, content_type AS contentType, language`;

/** `folder`: undefined lists every meeting, null only those outside any folder. */
export async function listMeetings(db: D1Database, q: string, folder?: string | null): Promise<MeetingListItem[]> {
  // instr, not LIKE: D1 caps LIKE patterns at 50 bytes, which is only 16 Japanese characters.
  if (!q) {
    const all = folder === undefined;
    const query = db.prepare(`SELECT ${COLS}, NULL AS match FROM meetings ${all ? "" : "WHERE folder_id IS ?"} ORDER BY created_at DESC LIMIT 500`);
    return (await (all ? query : query.bind(folder)).all<MeetingListItem>()).results;
  }
  return (await db.prepare(
    `SELECT * FROM (SELECT ${COLS}, (SELECT text FROM segments WHERE meeting_id = meetings.id AND instr(lower(text), ?1) ORDER BY idx LIMIT 1) AS match FROM meetings)
     WHERE match IS NOT NULL OR instr(lower(name), ?1) ORDER BY createdAt DESC LIMIT 100`).bind(q.replace(/[A-Z]/g, (c) => c.toLowerCase())).all<MeetingListItem>()).results;
}

export const getSegments = async (db: D1Database, id: string) =>
  (await db.prepare("SELECT idx, speaker, start, end, text FROM segments WHERE meeting_id = ? ORDER BY idx").bind(id).all<Segment>()).results;

export const getSpeakers = async (db: D1Database, id: string): Promise<Record<string, string>> =>
  Object.fromEntries((await db.prepare("SELECT id, name FROM speakers WHERE meeting_id = ?").bind(id).all<{ id: string; name: string }>()).results.map((r) => [r.id, r.name]));

export const listFolders = async (db: D1Database) =>
  (await db.prepare("SELECT id, name, parent_id AS parentId, created_at AS createdAt FROM folders ORDER BY name COLLATE NOCASE").all<Folder>()).results;

export const getUsage = async (db: D1Database) =>
  (await db.prepare("SELECT count(*) AS meetings, COALESCE(sum(duration), 0) AS seconds, COALESCE(sum(size), 0) AS bytes FROM meetings WHERE status <> 'uploading'").first<Usage>())!;

type Row = Omit<Meeting, "summary" | "segments" | "speakers"> & { summary: string | null };

export async function getMeeting(db: D1Database, id: string): Promise<Meeting | null> {
  const [row, segments, speakers] = await Promise.all([
    db.prepare(`SELECT ${COLS}, error, summary FROM meetings WHERE id = ?`).bind(id).first<Row>(),
    getSegments(db, id), getSpeakers(db, id),
  ]);
  return row && { ...row, summary: row.summary ? (JSON.parse(row.summary) as Summary) : null, segments, speakers };
}
