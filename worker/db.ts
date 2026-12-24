import type { Segment } from "../shared/meetings";
import type { Usage } from "../shared/library";

export const audioKey = (id: string) => `${id}/audio`;
export const rawKey = (id: string, run: string) => `${id}/transcript-${run}.json`;

export const getSegments = async (db: D1Database, id: string) =>
  (
    await db
      .prepare("SELECT idx, speaker, start, end, text FROM segments WHERE meeting_id = ? ORDER BY idx")
      .bind(id)
      .all<Segment>()
  ).results;

export const getSpeakers = async (db: D1Database, id: string): Promise<Record<string, string>> =>
  Object.fromEntries(
    (
      await db
        .prepare("SELECT id, name FROM speakers WHERE meeting_id = ?")
        .bind(id)
        .all<{ id: string; name: string }>()
    ).results.map((r) => [r.id, r.name]),
  );

/** What is in the trash is not counted as a record, but still takes up space. */
export const getUsage = async (db: D1Database) =>
  (await db
    .prepare(
      "SELECT count(*) FILTER (WHERE deleted_at IS NULL) AS meetings, COALESCE(sum(duration), 0) AS seconds, COALESCE(sum(size), 0) AS bytes FROM meetings WHERE status <> 'uploading'",
    )
    .first<Usage>())!;

export async function playbackKey(db: D1Database, id: string) {
  const attempt = await db
    .prepare("SELECT attempt FROM jobs WHERE meeting=? AND service='finish' AND state='done'")
    .bind(id)
    .first<number>("attempt");
  return attempt ? id + "/finish/" + attempt + "/playback.mp3" : audioKey(id);
}
