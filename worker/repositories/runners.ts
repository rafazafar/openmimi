export const keys = (db: D1Database) =>
  db.prepare("SELECT id,name,seen,version FROM runner_keys ORDER BY rowid");
export const createKey = (db: D1Database) =>
  db.prepare("INSERT INTO runner_keys(id,name,hash,creator) VALUES(?,?,?,?)");
export const revokeKey = (db: D1Database) => db.prepare("DELETE FROM runner_keys WHERE id=?");
export const authenticate = (db: D1Database) => db.prepare("SELECT id FROM runner_keys WHERE hash=?");
export const seen = (db: D1Database) =>
  db.prepare(
    "UPDATE runner_keys SET seen=?, version=? WHERE id=? AND (seen IS NULL OR seen<? OR version!=?)",
  );
export const load = (db: D1Database) =>
  db.prepare(
    "SELECT service,sum(state='waiting' OR lease<=?1) AS waiting,sum(state='running' AND lease>?1) AS running FROM jobs WHERE state IN ('waiting','running') AND due<=?1 GROUP BY service",
  );
