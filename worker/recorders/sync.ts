import { hasWebhook } from "../../shared/recorders/catalog";
import type { PlaudSelection } from "../../shared/recorders/connections";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { check, normalizeRecording } from "../../shared/recorders/normalize";
import type { IngestResult, Query, Reference, Selection } from "../../shared/recorders/types";
import { bad } from "../http";
import { RETRY } from "../steps";
import { changed, classify, RecorderError } from "./body";
import { cloud } from "./providers";
import { principal, type Source } from "./config";
import { maintenance, resolveSource } from "./connections";
import { assemble, discard, staging } from "./live";
import { ingest, ingestCloud } from "./media";
import { importPlaudRecording } from "./plaud-library";
import {
  pollPlaudConnections as pollPlaudWithEnqueue,
  syncPlaudOAuthConnection,
  triggerPlaudSync as triggerPlaudWithEnqueue,
} from "./plaud-sync";
import { current, digest, guard } from "./store";

export type Command =
  | { operation: "pull" | "sync"; query: Query; selection: Selection; ref?: Reference; restart?: boolean }
  | { operation: "plaud_sync" }
  | { operation: "plaud_import"; selection: PlaudSelection }
  | { operation: "event" }
  | { operation: "live"; capture: string };
type Job = { id: string; user_id: string; source_id: string; provider: string; input: string };
type Report = { items: IngestResult[]; next?: string };

async function dispatch(env: Env, id: string) {
  try {
    await env.RECORDER_SYNC.create({ id, params: { id } });
  } catch {
    const found = await env.RECORDER_SYNC.get(id)
      .then((job) => job.status())
      .catch(() => null);
    if (!found || found.status === "unknown") return;
  }
  await env.DB.prepare("UPDATE recorder_jobs SET state='running' WHERE id=? AND state='queued'")
    .bind(id)
    .run();
}

export async function enqueue(env: Env, s: Source, command: Command, snapshot?: unknown, receipt?: string) {
  const id = crypto.randomUUID(),
    g = guard(s);
  if (snapshot) await env.FILES.put(staging(id), JSON.stringify(snapshot));
  const filter =
    command.operation === "sync"
      ? await digest([command.query, command.selection])
      : // A selected file and a full sync must never compete for the same account.
        command.operation === "plaud_sync" || command.operation === "plaud_import"
        ? await digest(["plaud_sync"])
        : null;
  const [job] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO recorder_jobs (id,user_id,source_id,provider,operation,input,receipt,state,created_at,filter_hash)
      SELECT ?,?,?,?,?,?,?,'queued',?,? WHERE ${g.sql} ON CONFLICT DO NOTHING`,
    ).bind(
      id,
      s.userId,
      s.id,
      s.provider,
      command.operation,
      JSON.stringify({ ...command, ingestRevision: s.ingestRevision }),
      receipt ?? null,
      Date.now(),
      filter,
      ...g.args,
    ),
    ...(command.operation === "live"
      ? [
          env.DB.prepare(
            `UPDATE recorder_sessions SET state='sealed' WHERE id=? AND source_id=? AND user_id=? AND state='open'
      AND created_at>? AND chunks > 0 AND EXISTS (SELECT 1 FROM recorder_jobs WHERE id=?)`,
          ).bind(command.capture, s.id, s.userId, Date.now() - 86400000, id),
          env.DB.prepare("DELETE FROM recorder_jobs WHERE id=? AND changes()=0").bind(id),
        ]
      : []),
  ]);
  if (!job!.meta.changes) {
    if (snapshot) await env.FILES.delete(staging(id));
    if (
      s.ingestRevision &&
      !(await env.DB.prepare("SELECT 1 WHERE " + g.sql)
        .bind(...g.args)
        .first())
    )
      throw changed();
    if (command.operation === "plaud_sync" || command.operation === "plaud_import")
      throw new RecorderError(409, "sync_in_progress", "Plaud sync is already running.");
    if (filter) throw bad("Sync already running.", 409);
    return null;
  }
  if (
    command.operation === "live" &&
    !(await env.DB.prepare("SELECT 1 FROM recorder_jobs WHERE id=?").bind(id).first())
  )
    throw bad("Empty or closed capture.", 409);
  await dispatch(env, id);
  return id;
}

async function execute(
  env: Env,
  job: Job,
  s: Source,
  command: Exclude<Command, { operation: "plaud_sync" | "plaud_import" }>,
): Promise<Report & { checkpoint?: D1PreparedStatement }> {
  const user = await principal(env, s);
  await current(env, user, s);
  if (command.operation === "event") {
    check(hasWebhook(s.provider, s.paths));
    const item = await env.FILES.get(staging(job.id));
    check(item);
    const result = await ingest(env, s, user, job.id, normalizeRecording(await item.json()));
    if (result.status === "pending") throw new Error("Concurrent import.");
    return { items: [result] };
  }
  if (command.operation === "live") {
    check(s.paths.includes("omi-push"));
    const { raw, stream } = await assemble(env, s, command.capture);
    const result = await ingest(env, s, user, job.id, normalizeRecording(raw), stream);
    if (result.status === "pending") throw new Error("Concurrent import.");
    return { items: [result] };
  }
  const adapter = cloud(s),
    filter = await digest([command.query, command.selection]);
  const key = [user.id, s.id, filter];
  try {
    const cursor =
      command.restart || command.ref
        ? undefined
        : await env.DB.prepare(
            "SELECT cursor FROM recorder_checkpoints WHERE user_id=? AND source_id=? AND filter_hash=?",
          )
            .bind(...key)
            .first<string>("cursor");
    const page = command.ref
      ? { items: [command.ref], next: undefined }
      : await adapter.list!({ ...command.query, cursor: cursor ?? undefined });
    check(page.items.length <= (command.query.limit ?? 20) && (!page.next || page.next !== cursor));
    const items: IngestResult[] = [];
    for (const ref of page.items) {
      await current(env, user, s);
      const record = await adapter.read!(ref, command.selection);
      const result = record
        ? await ingestCloud(env, s, user, job.id, record)
        : { status: "skipped" as const };
      if (result.status === "pending") throw new Error("Concurrent import.");
      items.push(result);
    }
    const checkpoint = command.ref
      ? undefined
      : env.DB.prepare(
          `INSERT INTO recorder_checkpoints SELECT ?,?,?,?,? WHERE changes()=1
      ON CONFLICT DO UPDATE SET cursor=excluded.cursor,updated_at=excluded.updated_at`,
        ).bind(...key, page.next ?? null, Date.now());
    return { items, next: page.next, checkpoint };
  } finally {
    await adapter.close?.();
  }
}

export async function enqueuePlaudSync(env: Env, s: Source) {
  return enqueue(env, s, { operation: "plaud_sync" });
}

export async function pollPlaudConnections(env: Env, now = Date.now()) {
  return pollPlaudWithEnqueue(env, enqueuePlaudSync, now);
}

export async function triggerPlaudSync(
  env: Env,
  user: Parameters<typeof triggerPlaudWithEnqueue>[1],
  connectionId: string,
  options?: { skipRateLimit?: boolean },
) {
  return triggerPlaudWithEnqueue(env, user, connectionId, enqueuePlaudSync, options);
}

export async function runJob(env: Env, id: string) {
  const job = await env.DB.prepare("SELECT * FROM recorder_jobs WHERE id=? AND state IN ('queued','running')")
    .bind(id)
    .first<Job>();
  if (!job) return;
  const command: Command & { ingestRevision?: number } = JSON.parse(job.input);
  if (command.operation === "plaud_sync" || command.operation === "plaud_import") {
    const s = await resolveSource(env, job.source_id, job.user_id, "metadata", undefined, {
      provider: job.provider,
      ingestRevision: command.ingestRevision,
    });
    if (s.provider !== job.provider || command.ingestRevision !== s.ingestRevision) throw changed();
    const result =
      command.operation === "plaud_import"
        ? { items: [await importPlaudRecording(env, s, id, command.selection)] }
        : { items: [], summary: await syncPlaudOAuthConnection(env, job.source_id, job.user_id, id) };
    const g = guard(s);
    const saved = await env.DB.prepare(
      `UPDATE recorder_jobs SET input=NULL,state='done',result=? WHERE id=? AND state IN ('queued','running') AND ${g.sql}`,
    )
      .bind(JSON.stringify(result), id, ...g.args)
      .run();
    if (!saved.meta.changes) throw changed();
    return;
  }
  const hosted = command.operation === "pull" || command.operation === "sync";
  const s = await resolveSource(env, job.source_id, job.user_id, hosted ? "cloud" : "metadata", undefined, {
    provider: job.provider,
    ingestRevision: command.ingestRevision,
  });
  if (s.provider !== job.provider || command.ingestRevision !== s.ingestRevision) throw changed();
  const { checkpoint, ...result } = await execute(env, job, s, command);
  await current(env, await principal(env, s), s);
  const g = guard(s);
  // The checkpoint uses changes() from the immediately preceding job update.
  const [saved] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE recorder_jobs SET input=NULL,state='done',result=? WHERE id=? AND state IN ('queued','running') AND ${g.sql}`,
    ).bind(JSON.stringify(result), id, ...g.args),
    ...(checkpoint ? [checkpoint] : []),
    ...(s.ingestRevision
      ? [
          env.DB.prepare(
            `UPDATE recorder_connections SET status='ready',last_sync_at=?,last_error=NULL
      WHERE id=? AND user_id=? AND ingest_revision=? AND EXISTS (SELECT 1 FROM recorder_jobs WHERE id=? AND state='done')`,
          ).bind(Date.now(), s.id, s.userId, s.ingestRevision, id),
        ]
      : []),
  ]);
  if (!saved!.meta.changes) throw changed();
  if (command.operation === "event") await env.FILES.delete(staging(id));
  if (command.operation === "live") await discard(env, command.capture);
}

async function failJob(env: Env, id: string, failure: string) {
  const job = await env.DB.prepare(
    "SELECT user_id,source_id,input FROM recorder_jobs WHERE id=? AND state IN ('queued','running')",
  )
    .bind(id)
    .first<Job>();
  if (!job) return;
  const command = job.input && JSON.parse(job.input);
  const rev = command?.operation === "plaud_import" ? undefined : command?.ingestRevision;
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE recorder_jobs SET state='failed',input=NULL,result=? WHERE id=? AND state IN ('queued','running')",
    ).bind(JSON.stringify({ code: failure, retryable: failure === "unavailable" }), id),
    ...(rev && failure !== "configuration_changed"
      ? [
          env.DB.prepare(
            `UPDATE recorder_connections SET status=CASE WHEN status='needs_reconnect' THEN 'needs_reconnect' WHEN ?='invalid_grant' THEN 'needs_reconnect' ELSE 'error' END,last_error=?
      WHERE changes()=1 AND id=? AND user_id=? AND ingest_revision=? AND EXISTS (SELECT 1 FROM recorder_jobs WHERE id=? AND state='failed')`,
          ).bind(failure, failure, job.source_id, job.user_id, rev, id),
        ]
      : []),
  ]);
}

export class SyncRecorders extends WorkflowEntrypoint<Env, { id: string }> {
  override async run(event: Readonly<WorkflowEvent<{ id: string }>>, step: WorkflowStep) {
    const { id } = event.payload;
    const failure = await step
      .do("import recordings", { ...RETRY, timeout: "15 minutes" }, async () => {
        try {
          await runJob(this.env, id);
          return null;
        } catch (e) {
          const code = classify(e);
          if (code !== "unavailable") return code;
          throw new Error("Recorder temporarily unavailable.");
        }
      })
      .catch(() => "unavailable");
    if (failure)
      await step.do("report failure", RETRY, async () => {
        await failJob(this.env, id, failure);
      });
  }
}

export async function cleanup(env: Env) {
  const { DB, FILES } = env,
    cutoff = Date.now() - 86400000;
  const queued = await DB.prepare(
    "SELECT id FROM recorder_jobs WHERE state='queued' AND created_at>? LIMIT 10",
  )
    .bind(cutoff)
    .all<{ id: string }>();
  for (const job of queued.results) await dispatch(env, job.id);
  // Match the original ingestion revision before the same transaction clears job input.
  const expiredJobs = "created_at<? AND state IN ('queued','running')";
  await DB.batch([
    DB.prepare(
      `UPDATE recorder_connections SET status='error',last_error='unavailable'
      WHERE (id,user_id,ingest_revision) IN (
        SELECT source_id,user_id,CASE WHEN json_valid(input) THEN json_extract(input,'$.ingestRevision') END
        FROM recorder_jobs WHERE ${expiredJobs} AND operation<>'plaud_import')`,
    ).bind(cutoff),
    DB.prepare(
      `UPDATE recorder_jobs SET state='failed',input=NULL,result='{"code":"unavailable","retryable":true}'
      WHERE ${expiredJobs}`,
    ).bind(cutoff),
  ]);
  const expired = await DB.prepare(
    `UPDATE recorder_sessions SET state='expired' WHERE id IN
    (SELECT id FROM recorder_sessions WHERE created_at<? ORDER BY created_at LIMIT 10) RETURNING id`,
  )
    .bind(cutoff)
    .all<{ id: string }>();
  for (const row of expired.results) await discard(env, row.id);
  // Include orphaned snapshots from interrupted R2-to-D1 writes.
  let cursor: string | undefined;
  for (let i = 0; i < 20; i++) {
    const page = await FILES.list({ prefix: staging(""), cursor });
    const stale = page.objects.filter((o) => o.uploaded.getTime() < cutoff).map((o) => o.key);
    if (stale.length) await FILES.delete(stale);
    if (!page.truncated) break;
    cursor = page.cursor;
  }
  await DB.prepare("DELETE FROM recorder_jobs WHERE created_at<?")
    .bind(cutoff - 6 * 86400000)
    .run();
  await DB.prepare("DELETE FROM plaud_oauth_states WHERE expires_at<?").bind(Date.now()).run();
  const attachments = await DB.prepare(
    "SELECT meeting_id,claim_id,upload_id FROM recorder_attachments WHERE lease_until<? LIMIT 10",
  )
    .bind(Date.now())
    .all<{ meeting_id: string; claim_id: string; upload_id: string }>();
  for (const { meeting_id, claim_id, upload_id } of attachments.results) {
    const key = meeting_id + "/audio";
    await FILES.resumeMultipartUpload(key, upload_id)
      .abort()
      .catch(() => undefined);
    if ((await FILES.head(key))?.customMetadata?.claim === claim_id) await FILES.delete(key);
    await DB.prepare("DELETE FROM recorder_attachments WHERE claim_id=?").bind(claim_id).run();
  }
  const claims = await DB.prepare(
    `SELECT m.id, upload_id FROM meetings m JOIN recorder_items r ON m.id=r.meeting_id
    WHERE m.status='uploading' AND r.lease_until<? LIMIT 10`,
  )
    .bind(Date.now())
    .all<{ id: string; upload_id: string | null }>();
  for (const { id, upload_id } of claims.results) {
    const [removed] = await DB.batch([
      DB.prepare(
        "DELETE FROM recorder_items WHERE meeting_id=?1 AND lease_until<?2 AND EXISTS (SELECT 1 FROM meetings WHERE id=?1 AND status='uploading')",
      ).bind(id, Date.now()),
      DB.prepare("DELETE FROM meetings WHERE id=? AND status='uploading' AND changes()=1").bind(id),
    ]);
    if (!removed!.meta.changes) continue;
    if (upload_id)
      await FILES.resumeMultipartUpload(id + "/audio", upload_id)
        .abort()
        .catch(() => undefined);
    await FILES.delete(id + "/audio");
  }
  const counts = await maintenance(env);
  if (counts.rewrapped || counts.failed || counts.skipped) console.info("Recorder key maintenance", counts);
}
