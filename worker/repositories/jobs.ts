const held = "id=? AND key_id=? AND instance=? AND attempt=? AND state='running' AND lease>?";
export const activeCall = (db: D1Database) =>
  db.prepare("SELECT meeting FROM jobs WHERE busy_key=? AND state IN ('running','waiting')");
export const insertJob = (db: D1Database) =>
  db.prepare("INSERT INTO jobs(id,meeting,owner,service,call,busy_key,due) VALUES(?,?,?,?,?,?,?)");
export const requestStop = (db: D1Database) =>
  db.prepare(
    `UPDATE jobs SET stopping=1 WHERE meeting=? AND owner=? AND service!='finish' AND state IN ('waiting','running') RETURNING id`,
  );
export const holder = (db: D1Database) => db.prepare("SELECT * FROM jobs WHERE " + held);
export const claim = (db: D1Database) =>
  db.prepare(`UPDATE jobs SET state='running',attempt=attempt+1,key_id=?,instance=?,lease=?,
 phase=iif(service='finish','finishing','joining')
 WHERE id=(SELECT id FROM jobs WHERE service IN (SELECT value FROM json_each(?))
 AND ((state='waiting' AND due<=?) OR (state='running' AND lease<=?))
 ORDER BY due LIMIT 1) RETURNING id,meeting,service,attempt,call,phase,stopping`);
export const started = (db: D1Database) => db.prepare("SELECT created_at FROM meetings WHERE id=?");
export const renew = (db: D1Database) =>
  db.prepare("UPDATE jobs SET lease=?,phase=? WHERE " + held + " RETURNING stopping");
export const canUpload = (db: D1Database) =>
  db.prepare(
    "SELECT 1 FROM runner_attempts JOIN jobs ON job=id WHERE job=? AND runner_attempts.attempt=? AND runner_attempts.key_id=? AND runner_attempts.instance=? AND service!='finish' AND (jobs.attempt>runner_attempts.attempt OR jobs.lease IS NOT NULL)",
  );
export const insertPiece = (db: D1Database) =>
  db.prepare("INSERT OR IGNORE INTO runner_pieces(job,attempt,track,n,at,name) VALUES(?,?,?,?,?,?)");
export const piece = (db: D1Database) => db.prepare("SELECT * FROM runner_pieces WHERE job=? AND rowid=?");
export const listPieces = (db: D1Database) =>
  db.prepare(
    "SELECT rowid AS piece,attempt,track,n,at,name FROM runner_pieces WHERE job=? ORDER BY at,attempt,n",
  );
export const hasPieces = (db: D1Database) => db.prepare("SELECT 1 FROM runner_pieces WHERE job=?");
export const endJob = (db: D1Database) =>
  db.prepare("UPDATE jobs SET state=?,failure=?,tracks=?,due=?,lease=NULL WHERE " + held);
export const failMeeting = (db: D1Database) =>
  db.prepare("UPDATE meetings SET status='failed',error=? WHERE id=? AND changes()=1");
