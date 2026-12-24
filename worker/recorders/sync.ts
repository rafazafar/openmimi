import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { UpstreamError } from "../../shared/recorders/http";
import { check, InvalidRecording, normalizeRecording } from "../../shared/recorders/normalize";
import type { IngestResult, Query, Reference, Selection } from "../../shared/recorders/types";
import { bad } from "../http";
import { RETRY } from "../steps";
import { cloud, principal, source, type Source } from "./config";
import { digest } from "./store";
import { assemble, discard, staging } from "./live";
import { ingest, ingestCloud } from "./media";

export type Command = { operation: "pull" | "sync"; query: Query; selection: Selection; ref?: Reference; restart?: boolean }
  | { operation: "event" } | { operation: "live"; capture: string };
type Job = { id: string; user_id: string; source_id: string; provider: string; input: string };
type Report = { items: IngestResult[]; next?: string };

async function dispatch(env: Env, id: string) {
  try {
    await env.RECORDER_SYNC.create({ id, params: { id } });
  } catch {
    const found = await env.RECORDER_SYNC.get(id).then((job) => job.status()).catch(() => null);
    if (!found || found.status === "unknown") return;
  }
  await env.DB.prepare("UPDATE recorder_jobs SET state='running' WHERE id=? AND state='queued'").bind(id).run();
}

export async function enqueue(env: Env, s: Source, command: Command, snapshot?: unknown, receipt?: string) {
  const id = crypto.randomUUID();
  if (snapshot) await env.FILES.put(staging(id), JSON.stringify(snapshot));
  const filter = command.operation === "sync" ? await digest([command.query, command.selection]) : null;
  const [job] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO recorder_jobs (id,user_id,source_id,provider,operation,input,receipt,state,created_at,filter_hash)
      VALUES (?,?,?,?,?,?,?,'queued',?,?) ON CONFLICT DO NOTHING`).bind(id, s.userId, s.id, s.provider, command.operation, JSON.stringify(command), receipt ?? null, Date.now(), filter),
    ...(command.operation === "live" ? [env.DB.prepare(`UPDATE recorder_sessions SET state='sealed' WHERE id=? AND source_id=? AND user_id=? AND state='open'
      AND created_at>? AND chunks > 0 AND EXISTS (SELECT 1 FROM recorder_jobs WHERE id=?)`).bind(command.capture, s.id, s.userId, Date.now() - 86400000, id),
      env.DB.prepare("DELETE FROM recorder_jobs WHERE id=? AND changes()=0").bind(id)] : []),
  ]);
  if (!job!.meta.changes) {
    if (snapshot) await env.FILES.delete(staging(id));
    if (filter) throw bad("Sync already running.", 409);
    return null;
  }
  if (command.operation === "live" && !await env.DB.prepare("SELECT 1 FROM recorder_jobs WHERE id=?").bind(id).first()) throw bad("Empty or closed capture.", 409);
  await dispatch(env, id);
  return id;
}

async function execute(env: Env, job: Job, s: Source, command: Command): Promise<Report & { checkpoint?: D1PreparedStatement }> {
  const user = await principal(env, s);
  if (command.operation === "event") {
    check(s.paths.includes(s.provider + "-push"));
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
  const adapter = cloud(s), filter = await digest([command.query, command.selection]);
  const key = [user.id, s.id, filter];
  try {
    const cursor = command.restart || command.ref ? undefined : await env.DB.prepare("SELECT cursor FROM recorder_checkpoints WHERE user_id=? AND source_id=? AND filter_hash=?").bind(...key).first<string>("cursor");
    const page = command.ref ? { items: [command.ref], next: undefined } : await adapter.list!({ ...command.query, cursor: cursor ?? undefined });
    check(page.items.length <= (command.query.limit ?? 20) && (!page.next || page.next !== cursor));
    const items: IngestResult[] = [];
    for (const ref of page.items) {
      const record = await adapter.read!(ref, command.selection);
      const result = record ? await ingestCloud(env, s, user, job.id, record) : { status: "skipped" as const };
      if (result.status === "pending") throw new Error("Concurrent import.");
      items.push(result);
    }
    const checkpoint = command.ref ? undefined : env.DB.prepare(`INSERT INTO recorder_checkpoints SELECT ?,?,?,?,? WHERE changes()=1
      ON CONFLICT DO UPDATE SET cursor=excluded.cursor,updated_at=excluded.updated_at`).bind(...key, page.next ?? null, Date.now());
    return { items, next: page.next, checkpoint };
  } finally { await adapter.close?.(); }
}

export async function runJob(env: Env, id: string) {
  const job = await env.DB.prepare("SELECT * FROM recorder_jobs WHERE id=? AND state IN ('queued','running')").bind(id).first<Job>();
  if (!job) return;
  const s = source(env, job.source_id, job.user_id);
  check(s.provider === job.provider);
  const command: Command = JSON.parse(job.input);
  const { checkpoint, ...result } = await execute(env, job, s, command);
  // Advancing a cursor without a completed job could skip a page on workflow replay.
  await env.DB.batch([
    env.DB.prepare("UPDATE recorder_jobs SET input=NULL, state='done', result=? WHERE id=? AND state IN ('queued','running')").bind(JSON.stringify(result), id),
    ...(checkpoint ? [checkpoint] : []),
  ]);
  if (command.operation === "event") await env.FILES.delete(staging(id));
  if (command.operation === "live") await discard(env, command.capture);
}

export class SyncRecorders extends WorkflowEntrypoint<Env, { id: string }> {
  async run(event: Readonly<WorkflowEvent<{ id: string }>>, step: WorkflowStep) {
    const { id } = event.payload;
    const failure = await step.do("import recordings", { ...RETRY, timeout: "15 minutes" }, async () => {
      try { await runJob(this.env, id); return null; }
      catch (e) {
        if (e instanceof UpstreamError && e.status === 401) return "reconnect";
        if (e instanceof InvalidRecording || (e instanceof UpstreamError && e.status < 500 && e.status !== 429)) return "unsupported";
        throw new Error("Recorder temporarily unavailable.");
      }
    }).catch(() => "unavailable");
    if (failure) await step.do("report failure", RETRY, async () => {
      await this.env.DB.prepare("UPDATE recorder_jobs SET state='failed', input=NULL, result=? WHERE id=? AND state<>'done'")
        .bind(JSON.stringify({ code: failure, retryable: failure === "unavailable" }), id).run();
    });
  }
}

export async function cleanup(env: Env) {
  const { DB, FILES } = env, cutoff = Date.now() - 86400000;
  const queued = await DB.prepare("SELECT id FROM recorder_jobs WHERE state='queued' AND created_at>? LIMIT 10").bind(cutoff).all<{ id: string }>();
  for (const job of queued.results) await dispatch(env, job.id);
  await DB.prepare("UPDATE recorder_jobs SET state='failed',input=NULL WHERE created_at<? AND state IN ('queued','running')").bind(cutoff).run();
  const expired = await DB.prepare(`UPDATE recorder_sessions SET state='expired' WHERE id IN
    (SELECT id FROM recorder_sessions WHERE created_at<? ORDER BY created_at LIMIT 10) RETURNING id`).bind(cutoff).all<{ id: string }>();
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
  await DB.prepare("DELETE FROM recorder_jobs WHERE created_at<?").bind(cutoff - 6 * 86400000).run();
  const attachments = await DB.prepare("SELECT meeting_id,claim_id,upload_id FROM recorder_attachments WHERE lease_until<? LIMIT 10")
    .bind(Date.now()).all<{ meeting_id: string; claim_id: string; upload_id: string }>();
  for (const { meeting_id, claim_id, upload_id } of attachments.results) {
    const key = meeting_id + "/audio";
    await FILES.resumeMultipartUpload(key, upload_id).abort().catch(() => undefined);
    if ((await FILES.head(key))?.customMetadata?.claim === claim_id) await FILES.delete(key);
    await DB.prepare("DELETE FROM recorder_attachments WHERE claim_id=?").bind(claim_id).run();
  }
  const claims = await DB.prepare(`SELECT m.id, upload_id FROM meetings m JOIN recorder_items r ON m.id=r.meeting_id
    WHERE m.status='uploading' AND r.lease_until<? LIMIT 10`).bind(Date.now()).all<{ id: string; upload_id: string | null }>();
  for (const { id, upload_id } of claims.results) {
    const [removed] = await DB.batch([
      DB.prepare("DELETE FROM recorder_items WHERE meeting_id=?1 AND lease_until<?2 AND EXISTS (SELECT 1 FROM meetings WHERE id=?1 AND status='uploading')").bind(id, Date.now()),
      DB.prepare("DELETE FROM meetings WHERE id=? AND status='uploading' AND changes()=1").bind(id),
    ]);
    if (!removed!.meta.changes) continue;
    if (upload_id) await FILES.resumeMultipartUpload(id + "/audio", upload_id).abort().catch(() => undefined);
    await FILES.delete(id + "/audio");
  }
}
