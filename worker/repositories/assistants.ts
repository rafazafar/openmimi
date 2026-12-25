export const keyExists = (db: D1Database) => db.prepare("SELECT 1 FROM assistant_key").first<number>();
export const createKey = (db: D1Database, digest: string) =>
  db.prepare("INSERT OR IGNORE INTO assistant_key VALUES (1, ?)").bind(digest);
export const revokeKey = (db: D1Database) => db.prepare("DELETE FROM assistant_key");
export const matches = (db: D1Database, digest: string) =>
  db.prepare("SELECT 1 FROM assistant_key WHERE digest = ?").bind(digest).first<number>();

export const times = (db: D1Database, id: string) =>
  db
    .prepare("SELECT idx, start FROM segments WHERE meeting_id = ?")
    .bind(id)
    .all<{ idx: number; start: number }>();

// Limit both the number of rows and the text read from D1. Positions count Unicode code points.
export const lines = (db: D1Database, id: string, idx: number, offset: number) =>
  db
    .prepare(
      `SELECT idx, speaker, start, end, substr(text, iif(idx = ?2, ?3 + 1, 1), 20001) AS text
    FROM segments WHERE meeting_id = ?1 AND idx >= ?2 ORDER BY idx LIMIT 101`,
    )
    .bind(id, idx, offset)
    .all<import("../../shared/meetings").Segment>();
