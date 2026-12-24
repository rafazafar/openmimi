export const links = (db: D1Database) => db.prepare("SELECT * FROM discord_links");
export const saveLink = (db: D1Database) =>
  db.prepare("INSERT OR REPLACE INTO discord_links VALUES(?,?,?,?,?,?)");
export const unlink = (db: D1Database) => db.prepare("DELETE FROM discord_links WHERE channel=?");
export const link = (db: D1Database) => db.prepare("SELECT * FROM discord_links WHERE guild=? AND channel=?");
export const active = (db: D1Database) =>
  db.prepare(
    "SELECT id,owner FROM jobs WHERE busy_key=? AND call->>'channel'=? AND state IN ('running','waiting')",
  );
export const owner = (db: D1Database) =>
  db.prepare("SELECT id,name,email,picture,settings FROM users WHERE id=?");
export const destination = (db: D1Database) =>
  db.prepare(`SELECT j.thread,d.destination,d.locale FROM jobs j JOIN discord_links d
 ON d.guild=j.call->>'guild' AND d.channel=j.call->>'channel' AND d.owner=j.owner AND d.destination=j.call->>'destination'
 JOIN meetings m ON m.id=j.meeting AND d.folder=m.folder_id
 WHERE j.meeting=? AND j.service='discord' AND m.deleted_at IS NULL`);
export const setThread = (db: D1Database) => db.prepare("UPDATE jobs SET thread=? WHERE id=?");
