import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";

const { MIGRATION_DB: db, MIGRATIONS: migrations } = env as unknown as {
  MIGRATION_DB: D1Database;
  MIGRATIONS: D1Migration[];
};
const tables = [
  "users",
  "calendars",
  "folders",
  "meetings",
  "recorder_items",
  "recorder_checkpoints",
  "recorder_jobs",
  "recorder_sessions",
  "recorder_chunks",
  "recorder_attachments",
];
const snapshot = async () =>
  Promise.all(
    [
      ...tables.map((t) => "SELECT * FROM " + t),
      "SELECT name,sql FROM sqlite_master WHERE type IN ('index','trigger') AND tbl_name<>'recorder_connections' ORDER BY name",
      "PRAGMA foreign_key_check",
    ].map((q) => db.prepare(q).raw()),
  );

test("Recorder migrations preserve data on a live 0019 schema and repeatable through the D1 ledger", async () => {
  const at = migrations.findIndex((m) => m.name.startsWith("0020"));
  expect(at).toBeGreaterThan(0);
  await applyD1Migrations(db, migrations.slice(0, at));
  const capture =
    "INSERT INTO recorder_sessions (id,user_id,source_id,session_id,created_at,state) VALUES ('live','a','omi','session',0,'open')";
  await db.batch(
    [
      "INSERT INTO users(id,name,created_at) VALUES ('everyone','Everyone',0),('a','Alice',1),('b','Bob',2)",
      "INSERT INTO folders(id,name,owner_id,created_at) VALUES ('f','Inbox','a',0)",
      "INSERT INTO calendars(user_id,provider,email,token,connected_at) VALUES ('a','google','a@test','opaque',0)",
      "INSERT INTO meetings(id,filename,language,status,content_type,size,created_at,folder_id) VALUES ('m','file','ja','ready','text/plain',0,0,'f'),('n','clip','en','uploading','audio/wav',44,0,NULL)",
      `INSERT INTO recorder_items VALUES ('a','omi','omi','files','x','m','committed',NULL,NULL,NULL,NULL,0,1,0,NULL),
      ('a','omi','omi','files','y','n','reserved','claim','attempt','manifest',100,0,1,0,NULL),
      ('everyone','clip','usb','files','z',NULL,'tombstone',NULL,NULL,NULL,NULL,0,0,0,NULL)`,
      "INSERT INTO recorder_checkpoints VALUES ('a','omi','filter','next',0)",
      "INSERT INTO recorder_jobs(id,user_id,source_id,provider,operation,input,state,created_at) VALUES ('j','a','omi','omi','sync','{}','queued',0)",
      capture,
      "INSERT INTO recorder_chunks VALUES ('live',0,'key','audio',8,'delivery')",
      "INSERT INTO recorder_attachments VALUES ('m','attach','attempt','upload','hash',10,1,999)",
    ].map((s) => db.prepare(s)),
  );
  const before = await snapshot();
  expect(before.at(-1)).toEqual([]);
  for (let i = 0; i < 2; i++) {
    await applyD1Migrations(db, migrations.slice(0, at + 1));
    expect(await snapshot()).toEqual(before);
  }
  expect(await db.prepare("SELECT count(*) FROM recorder_connections").first("count(*)")).toBe(0);
  expect(await env.DB.prepare("SELECT count(*) FROM recorder_connections").first("count(*)")).toBe(0);
  await expect(db.prepare(capture.replace("'live','a'", "'other','b'")).run()).rejects.toThrow();
  const create = (id: string, hook: string) =>
    db
      .prepare(
        `INSERT INTO recorder_connections
    (id,user_id,label,provider,paths,uid,webhook_id,webhook_secret_iv,webhook_secret_ciphertext,webhook_secret_key_id,created_at,updated_at)
    VALUES (?,'b','Omi','omi','["omi-push"]','uid',?,'iv','secret','k1',1,1)`,
      )
      .bind("rc_" + id.repeat(64), "wh_" + hook.repeat(64))
      .run();
  await create("a", "b");
  expect(migrations[at + 1]?.name).toMatch(/^0021/);
  await applyD1Migrations(db, migrations.slice(0, at + 2));
  expect(await snapshot()).toEqual(before);
  expect(await db.prepare("SELECT last_id FROM recorder_maintenance").first("last_id")).toBe("");
  await db
    .prepare("UPDATE recorder_maintenance SET last_id=?")
    .bind("rc_" + "a".repeat(64))
    .run();
  await applyD1Migrations(db, migrations.slice(0, at + 2));
  expect(await db.prepare("SELECT last_id FROM recorder_maintenance").first("last_id")).toBe(
    "rc_" + "a".repeat(64),
  );
  const saved = await db.prepare("SELECT * FROM recorder_connections").raw();
  await applyD1Migrations(db, migrations.slice(0, at + 3));
  expect(await db.prepare("SELECT * FROM recorder_connections").raw()).toEqual(saved);
  expect(await snapshot()).toEqual(before);
  await expect(create("a", "c")).rejects.toThrow();
  await expect(create("b", "b")).rejects.toThrow();
  await expect(
    db.prepare("UPDATE recorder_connections SET credentials_iv='partial'").run(),
  ).rejects.toThrow();
  const doway = migrations.findIndex((m) => m.name.startsWith("0032"));
  expect(doway).toBeGreaterThan(at + 3);
  await applyD1Migrations(db, migrations.slice(0, doway));
  await db
    .prepare(
      `UPDATE recorder_connections SET plaud_progress='{"stage":"files"}',revision=3,ingest_revision=2`,
    )
    .run();
  const rows = () => db.prepare("SELECT * FROM recorder_connections ORDER BY id").all();
  const indexes = () =>
    db
      .prepare(
        "SELECT name,sql FROM sqlite_master WHERE type='index' AND tbl_name='recorder_connections' ORDER BY name",
      )
      .raw();
  const { results: previous } = await rows(),
    previousIndexes = await indexes();
  const add = () =>
    db
      .prepare(
        `INSERT INTO recorder_connections
    (id,user_id,label,provider,paths,unofficial,experimental,created_at,updated_at)
    VALUES (?,'b','Card','doway','["doway-gatt"]',1,1,0,0)`,
      )
      .bind("rc_" + "d".repeat(64))
      .run();
  await expect(add()).rejects.toThrow();
  await applyD1Migrations(db, migrations.slice(0, doway + 1));
  expect((await rows()).results).toEqual(previous);
  expect(await indexes()).toEqual(previousIndexes);
  await add();
  expect(await db.prepare("PRAGMA foreign_key_check").raw()).toEqual([]);
  await expect(create("c", "b")).rejects.toThrow();
  await db.prepare("DELETE FROM users WHERE id='b'").run();
  expect(await db.prepare("SELECT id FROM recorder_connections").first()).toBeNull();
  expect(await db.prepare("PRAGMA foreign_key_check").raw()).toEqual([]);
});
