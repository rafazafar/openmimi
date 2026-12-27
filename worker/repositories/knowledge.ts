import type { Knowledge } from "../../shared/knowledge";
export type Row = {
  rev: number;
  auto: number;
  running: number;
  rebuilding: number;
  lease: number;
  error: string | null;
  runs: string;
};
export type Batch = {
  meeting: string;
  revision: number;
  previous: string;
  token: string;
  changes: string;
  staging: number;
};
export type RecordSource = { id: string; name: string; created: number; revision: number };
export type Log = Knowledge["runs"][number] & { token: string };
const initial: Row = { rev: 0, auto: 0, running: 0, rebuilding: 0, lease: 0, error: null, runs: "[]" };
// A direct project grant propagates throughout the tree. If the project is
// workspace-visible, every path down to a shared source must also be visible.
const sources = `WITH RECURSIVE tree(id,closed) AS (
 SELECT id,everyone=0 FROM folders WHERE id=? AND parent_id IS NULL
 UNION ALL SELECT f.id,t.closed FROM folders f JOIN tree t ON f.parent_id=t.id WHERE t.closed OR f.everyone>0
) SELECT m.id,coalesce(m.title,m.summary->>'title',m.filename) name,m.created_at created,m.knowledge_rev revision
 FROM meetings m JOIN tree t ON t.id=m.folder_id
 WHERE (t.closed OR m.everyone>0) AND m.deleted_at IS NULL AND m.status IN ('ready','failed','summarizing')
 AND EXISTS(SELECT 1 FROM segments WHERE meeting_id=m.id)
 ORDER BY m.created_at,m.id`;
export async function load(db: D1Database, id: string) {
  const [meta, records, batches, edits] = await db.batch([
    db.prepare("SELECT * FROM knowledge WHERE project=?").bind(id),
    db.prepare(sources).bind(id),
    db.prepare("SELECT * FROM knowledge_batches WHERE project=?").bind(id),
    db.prepare("SELECT at,command FROM knowledge_edits WHERE project=? ORDER BY seq").bind(id),
  ]);
  return {
    row: (meta!.results[0] as Row | undefined) ?? initial,
    sources: records!.results as RecordSource[],
    batches: batches!.results as Batch[],
    edits: edits!.results as { at: number; command: string }[],
  };
}
export function lines(db: D1Database, id: string) {
  return db
    .prepare(
      `SELECT s.idx,s.start,s.text,coalesce(p.name,s.speaker) speaker FROM segments s
 LEFT JOIN speakers p ON p.meeting_id=s.meeting_id AND p.id=s.speaker WHERE s.meeting_id=? ORDER BY s.idx`,
    )
    .bind(id);
}
export function ensure(db: D1Database, id: string) {
  return db
    .prepare(
      "INSERT OR IGNORE INTO knowledge(project) SELECT id FROM folders WHERE id=? AND parent_id IS NULL",
    )
    .bind(id);
}
export async function save(db: D1Database, id: string, row: Row, command?: string | string[], reset = false) {
  const stmts = [ensure(db, id)];
  // Keep the existing one-edit-per-entry replay format. A selection shares one revision guard.
  if (command)
    stmts.push(
      db
        .prepare(
          "INSERT INTO knowledge_edits(project,at,command) SELECT project,?,value FROM knowledge,json_each(?) WHERE project=? AND rev=?",
        )
        .bind(Date.now(), JSON.stringify(Array.isArray(command) ? command : [command]), id, row.rev),
    );
  if (reset)
    stmts.push(
      db
        .prepare(
          "DELETE FROM knowledge_batches WHERE staging=1 AND project=? AND EXISTS(SELECT 1 FROM knowledge WHERE project=? AND rev=?)",
        )
        .bind(id, id, row.rev),
    );
  stmts.push(
    db
      .prepare(
        "UPDATE knowledge SET rev=rev+1,auto=?,running=?,rebuilding=?,error=?,lease=0 WHERE project=? AND rev=?",
      )
      .bind(row.auto, row.running, row.rebuilding, row.error, id, row.rev),
  );
  return (await db.batch(stmts)).at(-1)!.meta.changes;
}
export async function claim(db: D1Database, id: string, now: number) {
  return db
    .prepare(
      "UPDATE knowledge SET lease=?,checked=? WHERE project=? AND lease<? AND (running OR (auto AND error IS NULL))",
    )
    .bind(now + 180000, now, id, now)
    .run();
}
export function due(db: D1Database, now: number) {
  return db
    .prepare(
      "SELECT project FROM knowledge WHERE lease<? AND (running OR (auto AND error IS NULL)) ORDER BY checked LIMIT 10",
    )
    .bind(now);
}
export async function commit(
  db: D1Database,
  id: string,
  row: Row,
  batch: Batch | null,
  done: boolean,
  log?: Log,
  reason = "failed",
) {
  const statements: D1PreparedStatement[] = [];
  const guard = "EXISTS(SELECT 1 FROM knowledge WHERE project=? AND rev=? AND lease=?)";
  const args = [id, row.rev, row.lease];
  if (batch)
    statements.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO knowledge_batches(project,meeting,staging,revision,previous,token,changes)
 SELECT ?,?,?,?,?,?,? WHERE ${guard} AND EXISTS(SELECT 1 FROM meetings WHERE id=? AND knowledge_rev=?)`,
        )
        .bind(
          id,
          batch.meeting,
          batch.staging,
          batch.revision,
          batch.previous,
          batch.token,
          batch.changes,
          ...args,
          batch.meeting,
          batch.revision,
        ),
    );
  // Publish the staging chain only after a fresh read verifies the whole chain.
  if (done && row.rebuilding) {
    statements.push(
      db
        .prepare(`DELETE FROM knowledge_batches WHERE project=? AND staging=0 AND ${guard}`)
        .bind(id, ...args),
      db
        .prepare(`UPDATE knowledge_batches SET staging=0 WHERE project=? AND staging=1 AND ${guard}`)
        .bind(id, ...args),
    );
  }
  const runs = log ? JSON.stringify([log, ...(JSON.parse(row.runs) as Log[])].slice(0, 50)) : row.runs;
  statements.push(
    db
      .prepare(
        `UPDATE knowledge SET runs=?,rev=rev+?,lease=0,running=?,rebuilding=?,error=? WHERE project=? AND rev=? AND lease=?`,
      )
      .bind(
        runs,
        Number(Boolean(log || row.running || row.rebuilding)),
        Number(!done && !log?.failed),
        done ? 0 : row.rebuilding,
        log?.failed ? reason : null,
        ...args,
      ),
  );
  return (await db.batch(statements)).at(-1)!.meta.changes;
}
