import { hasWebhook, catalog, manifests, cloudPath } from "../../shared/recorders/catalog";
import {
  capabilities,
  credentialKeys,
  defaultPlaudSyncOptions,
  isConnection,
  localPaths,
  sameTools,
  type AuthMode,
  type Catalog,
  type Connection,
  type Options,
  type PlaudSyncOptions,
  type Summary,
  type SyncSummary,
} from "../../shared/recorders/connections";
import { https } from "../../shared/recorders/http";
import { usesAccess, type User } from "../auth";
import { bad } from "../http";
import { changed, invalidHook, missing, RecorderError, stale } from "./body";
import { envSource, sources, type Source } from "./config";
import {
  corrupt,
  grace,
  identifier,
  inGrace,
  keyring,
  open,
  proof,
  purposes,
  seal,
  type Envelope,
  type Purpose,
  type Ring,
} from "./crypto";
import { discard, staging } from "./live";
import { isPlaudOAuthBundle, parsePlaudSyncOptions } from "./plaud-oauth";
import { credentials, destination, endpoint, validate } from "./validation";

export type Row = {
  id: string;
  user_id: string;
  label: string;
  provider: Source["provider"];
  paths: string;
  uid: string | null;
  folder_id: string | null;
  organization: string | null;
  audio_hosts: string;
  model: string | null;
  firmware: string | null;
  endpoint: string | null;
  tools: string | null;
  local: number;
  unofficial: number;
  experimental: number;
  webhook_id: string | null;
  rotated_at: number | null;
  bridge_token_created_at: number | null;
  has_token: number;
  has_credentials: number;
  status: Connection["status"];
  last_sync_at: number | null;
  last_error: Connection["lastError"];
  auth_mode: AuthMode;
  account_id: string | null;
  account_label: string | null;
  token_expires_at: number | null;
  oauth_origin: string | null;
  auto_sync: number;
  sync_options: string | null;
  plaud_progress: string | null;
  last_sync_summary: string | null;
  last_error_detail: string | null;
  created_at: number;
  updated_at: number;
  revision: number;
  ingest_revision: number;
};
const metadata = `id,user_id,label,provider,paths,uid,folder_id,organization,audio_hosts,model,firmware,endpoint,tools,
  local,unofficial,experimental,webhook_id,rotated_at,bridge_token_created_at,status,last_sync_at,last_error,
  auth_mode,account_id,account_label,token_expires_at,oauth_origin,auto_sync,sync_options,plaud_progress,last_sync_summary,last_error_detail,
  created_at,updated_at,revision,ingest_revision,bridge_token_hash IS NOT NULL AS has_token,
  credentials_ciphertext IS NOT NULL AS has_credentials`;
type Encrypted = Record<`${Purpose}_${"ciphertext" | "iv" | "key_id"}`, string | null>;
type Columns = Record<string, string | number | null>;
function columns(p: Purpose, value?: Envelope): Columns {
  return {
    [p + "_ciphertext"]: value?.ciphertext ?? null,
    [p + "_iv"]: value?.iv ?? null,
    [p + "_key_id"]: value?.keyId ?? null,
  };
}
function envelope(row: Encrypted, p: Purpose): Envelope {
  return { keyId: row[`${p}_key_id`]!, ciphertext: row[`${p}_ciphertext`]!, iv: row[`${p}_iv`]! };
}
function settings(r: Row): Options {
  return {
    uid: r.uid,
    folderId: r.folder_id,
    organization: r.organization,
    audioHosts: JSON.parse(r.audio_hosts),
    model: r.model,
    firmware: r.firmware,
    endpoint: r.endpoint,
    tools: r.tools && JSON.parse(r.tools),
    local: !!r.local,
    unofficial: !!r.unofficial,
    experimental: !!r.experimental,
  };
}
function optionsSQL(o: Options): Columns {
  return {
    uid: o.uid,
    folder_id: o.folderId,
    organization: o.organization,
    audio_hosts: JSON.stringify(o.audioHosts),
    model: o.model,
    firmware: o.firmware,
    endpoint: o.endpoint,
    tools: o.tools && JSON.stringify(o.tools),
    local: +o.local,
    unofficial: +o.unofficial,
    experimental: +o.experimental,
  };
}
function callback(base: string, provider: string, id: string) {
  try {
    const url = new URL(base);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) https(base);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error();
    return url.origin + "/api/hooks/recorders/" + provider + "/" + id;
  } catch {
    return null;
  }
}
function requireCallback(env: Env, origin: string, provider: string, id: string) {
  // Preserve the validated request-origin fallback for one-time issuance.
  // The catalog only advertises a callback with a configured origin.
  const url = callback(env.APP_URL || origin, provider, id);
  if (!url) throw bad("Set a public HTTPS APP_URL for recorder webhooks.", 503);
  return url;
}
function parseSyncSummary(raw: string | null): SyncSummary | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<SyncSummary>;
    if (
      typeof v.imported === "number" &&
      typeof v.skipped === "number" &&
      typeof v.failed === "number" &&
      typeof v.at === "number"
    ) {
      return {
        imported: v.imported,
        existing: typeof v.existing === "number" ? v.existing : 0,
        skipped: v.skipped,
        failed: v.failed,
        at: v.at,
      };
    }
  } catch {
    return null;
  }
  return null;
}

function safeSyncOptions(raw: string | null): PlaudSyncOptions {
  if (!raw) return { ...defaultPlaudSyncOptions };
  try {
    return parsePlaudSyncOptions(JSON.parse(raw));
  } catch {
    return { ...defaultPlaudSyncOptions };
  }
}

export function summary(env: Env, r: Row): Connection {
  const options = settings(r),
    paths: string[] = JSON.parse(r.paths),
    isOAuth = r.auth_mode === "oauth",
    caps = capabilities(paths, !!r.has_credentials, options.audioHosts, options.local);
  return {
    managedBy: "user",
    id: r.id,
    label: r.label,
    provider: r.provider,
    paths,
    options,
    folderId: r.folder_id ?? undefined,
    model: r.model ?? undefined,
    firmware: r.firmware ?? undefined,
    status: r.status,
    lastSyncAt: r.last_sync_at,
    lastError: r.last_error,
    authMode: r.auth_mode ?? "manual",
    accountId: r.account_id,
    accountLabel: r.account_label,
    autoSync: !!r.auto_sync,
    syncOptions: isOAuth ? safeSyncOptions(r.sync_options) : undefined,
    lastSyncSummary: parseSyncSummary(r.last_sync_summary),
    lastErrorDetail: r.last_error_detail,
    revision: r.revision,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    hasCredentials: !!r.has_credentials,
    hasWebhookSecret: !!r.webhook_id,
    webhookUrl: r.webhook_id && callback(env.APP_URL, r.provider, r.webhook_id),
    rotatedAt: r.rotated_at,
    hasBridgeToken: !!r.has_token,
    bridgeTokenCreatedAt: r.bridge_token_created_at,
    ...caps,
    audio: caps.audio || (isOAuth && !!r.has_credentials),
  };
}
function describe(s: Source): Summary {
  const { id, provider, paths, folderId, model, firmware } = s;
  const saved = !!s.secrets[credentialKeys[provider]!] && (!manifests[provider].endpoint || !!s.endpoint);
  const { cloud, audio } = capabilities(paths, saved, s.audioHosts, s.local);
  return {
    id,
    provider,
    paths,
    folderId,
    model,
    firmware,
    cloud,
    audio,
    label: id,
    managedBy: "env",
    status: "managed",
    lastSyncAt: null,
    lastError: null,
  };
}
export async function listConnections(env: Env, user: User): Promise<Catalog> {
  const rows = await env.DB.prepare(
    `SELECT ${metadata} FROM recorder_connections WHERE user_id=? ORDER BY created_at DESC,id`,
  )
    .bind(user.id)
    .all<Row>();
  const mine: Summary[] = rows.results.map((r) => summary(env, r));
  let envError: true | undefined;
  try {
    mine.push(
      ...sources(env)
        .filter((s) => s.userId === user.id)
        .map(describe),
    );
  } catch {
    envError = true;
  }
  const ids = new Set(mine.map((s) => s.id));
  const checkpoints = await env.DB.prepare(
    "SELECT source_id AS source,updated_at AS updatedAt,cursor IS NOT NULL AS more FROM recorder_checkpoints WHERE user_id=?",
  )
    .bind(user.id)
    .all<{ source: string; updatedAt: number; more: number }>();
  return {
    sources: mine,
    envError,
    checkpoints: checkpoints.results.filter((c) => ids.has(c.source)),
    adapters: catalog.map((d) => {
      if (d.state === "stub") return d;
      if (!mine.some((s) => s.paths.includes(d.id)))
        return {
          ...d,
          state: "disabled",
          reason: d.reason ?? "No configured source or missing credentials.",
        };
      const audio =
        manifests[d.provider].audioHosts && cloudPath(d.provider, [d.id])
          ? mine.some((s) => s.paths.includes(d.id) && s.audio)
          : d.capabilities.audio;
      return { ...d, state: "available", capabilities: { ...d.capabilities, audio }, reason: undefined };
    }),
  };
}

export async function owned(env: Env, id: string, userId: string) {
  if (!isConnection(id)) {
    if (sources(env).some((s) => s.id === id && s.userId === userId))
      throw new RecorderError(403, "env_managed", "Managed by server config.");
    throw missing();
  }
  const row = await env.DB.prepare(`SELECT ${metadata} FROM recorder_connections WHERE id=? AND user_id=?`)
    .bind(id, userId)
    .first<Row>();
  if (!row || usesAccess(env) === (userId === "everyone")) throw missing();
  return row;
}
export function asSource(r: Row): Source {
  return {
    id: r.id,
    provider: r.provider,
    userId: r.user_id,
    paths: JSON.parse(r.paths),
    ingestRevision: r.ingest_revision,
    uid: r.uid ?? undefined,
    organization: r.organization ?? undefined,
    folderId: r.folder_id ?? undefined,
    local: !!r.local,
    audioHosts: JSON.parse(r.audio_hosts),
    endpoint: r.endpoint ?? undefined,
    tools: r.tools ? JSON.parse(r.tools) : undefined,
    secrets: {},
  };
}
async function decrypt(ring: Ring, row: Row & Encrypted, p: Purpose) {
  const value = await open(ring, row, p, envelope(row, p));
  if (p === "credentials") {
    try {
      const parsed: unknown = JSON.parse(value);
      const ok =
        row.auth_mode === "oauth" ? isPlaudOAuthBundle(parsed) : Boolean(credentials(row.provider, parsed));
      if (!ok) throw corrupt();
    } catch {
      throw corrupt();
    }
  }
  return value;
}
export async function readSecret(env: Env, r: Row, p: Purpose) {
  // Labels and proof rotations must not interrupt an in-flight cloud job.
  const credential = p === "credentials";
  const row = await env.DB.prepare(
    `SELECT ${Object.keys(columns(p))} FROM recorder_connections WHERE id=? AND user_id=? AND ${credential ? "ingest_revision" : "revision"}=?`,
  )
    .bind(r.id, r.user_id, credential ? r.ingest_revision : r.revision)
    .first<Encrypted>();
  if (!row) throw stale();
  return decrypt(await keyring(env), { ...r, ...row }, p);
}
export async function resolveSource(
  env: Env,
  id: string,
  userId: string,
  need: "metadata" | "cloud",
  origin?: string,
  expected?: { provider: string; ingestRevision?: number },
) {
  if (!isConnection(id)) return envSource(env, id, userId);
  const r = await owned(env, id, userId),
    s = asSource(r);
  if (expected && (expected.provider !== r.provider || expected.ingestRevision !== r.ingest_revision))
    throw changed();
  if (need === "cloud" && r.has_credentials) {
    if (s.endpoint) endpoint(s.endpoint, env.APP_URL, origin);
    s.secrets = JSON.parse(await readSecret(env, r, "credentials"));
  }
  return s;
}
export async function webhookSource(env: Env, provider: "omi" | "pocket", webhookId: string) {
  if (!/^wh_[a-f0-9]{64}$/.test(webhookId)) throw invalidHook();
  // Read both proofs from the same snapshot, even if a rotation is in progress.
  const r = await env.DB.prepare(
    `SELECT ${metadata},${Object.keys(columns("webhook_secret"))},${Object.keys(columns("previous_webhook_secret"))}
    FROM recorder_connections WHERE provider=? AND webhook_id=?`,
  )
    .bind(provider, webhookId)
    .first<Row & Encrypted>();
  if (!r || usesAccess(env) === (r.user_id === "everyone")) throw invalidHook();
  const s = asSource(r);
  if (!hasWebhook(provider, s.paths)) throw invalidHook();
  s.webhook = { id: webhookId, revision: r.revision };
  const ring = await keyring(env);
  s.secrets[manifests[provider].webhookSecret!] = await decrypt(ring, r, "webhook_secret");
  if (r.rotated_at != null && inGrace(Date.now() - r.rotated_at)) {
    s.secrets.PREVIOUS_WEBHOOK_SECRET = await decrypt(ring, r, "previous_webhook_secret");
    s.secrets.ROTATED_AT = String(r.rotated_at);
  }
  return s;
}
export const bridgeRow = (env: Env, id: string) =>
  env.DB.prepare(`SELECT ${metadata},bridge_token_hash FROM recorder_connections WHERE id=?`)
    .bind(id)
    .first<Row & { bridge_token_hash: string | null }>();

const assignments = (values: Columns) =>
  Object.keys(values)
    .map((k) => k + "=?")
    .join(",");
export async function update(env: Env, r: Row, values: Columns, expire = false) {
  // Both dependent operations use the immediately preceding revision check.
  // MCP configuration and Omi captures belong to disjoint providers.
  const resetCursor = "endpoint" in values || "tools" in values;
  const [saved, related] = await env.DB.batch<{ id: string }>([
    env.DB.prepare(
      `UPDATE recorder_connections SET ${assignments(values)},updated_at=?,revision=revision+1
      WHERE id=? AND user_id=? AND revision=? RETURNING id`,
    ).bind(...Object.values(values), Date.now(), r.id, r.user_id, r.revision),
    ...(expire
      ? [
          env.DB.prepare(
            `UPDATE recorder_sessions SET state='expired' WHERE changes()=1 AND user_id=? AND source_id=?
      AND state IN ('open','sealed') RETURNING id`,
          ).bind(r.user_id, r.id),
        ]
      : []),
    ...(resetCursor
      ? [
          env.DB.prepare(
            "DELETE FROM recorder_checkpoints WHERE changes()=1 AND user_id=? AND source_id=?",
          ).bind(r.user_id, r.id),
        ]
      : []),
  ]);
  if (!saved!.results.length) throw stale();
  if (expire) for (const c of related!.results) await discard(env, c.id);
}
const clearPrevious = { ...columns("previous_webhook_secret"), rotated_at: null };
const revoke = { bridge_token_hash: null, bridge_token_created_at: null };
export async function save(env: Env, user: User, origin: string, input: unknown, row?: Row) {
  const old = row && summary(env, row);
  const { label, provider, paths, options, secret, push, autoSync, syncOptions } = validate(
    input,
    [env.APP_URL, origin],
    old,
  );
  await destination(env.DB, user, options.folderId);
  const rebind =
    push &&
    (!old?.hasWebhookSecret ||
      old.options.uid !== options.uid ||
      old.options.organization !== options.organization);
  const local = (p: string[], o: Options) =>
    localPaths(p, o.local)
      .map((d) => d.id)
      .join();
  for (let attempt = 0; ; attempt++) {
    const id = row?.id ?? identifier("rc"),
      binding = { id, user_id: user.id, provider };
    const values: Columns = { label, paths: JSON.stringify(paths), ...optionsSQL(options) };
    if (old?.authMode === "oauth") {
      if (autoSync !== undefined) values.auto_sync = Number(autoSync);
      if (syncOptions !== undefined) values.sync_options = JSON.stringify(syncOptions);
    }
    if (row && old) {
      // Object key order has no effect on the provider's pagination contract.
      if (sameTools(options.tools, old.options.tools)) delete values.tools;
      for (const key of Object.keys(values)) if (values[key] === row[key as keyof Row]) delete values[key];
      if (
        old.options.folderId !== options.folderId ||
        local(old.paths, old.options) !== local(paths, options)
      )
        Object.assign(values, revoke);
    }
    if (secret || (secret === null && old?.hasCredentials))
      Object.assign(
        values,
        columns(
          "credentials",
          secret ? await seal(await keyring(env), binding, "credentials", JSON.stringify(secret)) : undefined,
        ),
      );
    let issuance;
    if (rebind) {
      const webhook_id = identifier("wh"),
        webhookSecret = proof();
      issuance = { webhookUrl: requireCallback(env, origin, provider, webhook_id), webhookSecret };
      Object.assign(
        values,
        { webhook_id },
        clearPrevious,
        columns("webhook_secret", await seal(await keyring(env), binding, "webhook_secret", webhookSecret)),
      );
    } else if (!push && row?.webhook_id)
      Object.assign(values, { webhook_id: null }, clearPrevious, columns("webhook_secret"));
    try {
      if (row) {
        const metadataOnlyKeys = new Set(["label", "auto_sync", "sync_options"]);
        if (Object.keys(values).some((k) => !metadataOnlyKeys.has(k))) {
          Object.assign(
            values,
            old?.authMode === "oauth"
              ? { ingest_revision: row.ingest_revision + 1 }
              : {
                  ingest_revision: row.ingest_revision + 1,
                  status: "untested",
                  last_error: null,
                },
          );
        }
        // A no-op PATCH still checks the revision.
        if (!Object.keys(values).length) values.label = label;
        await update(
          env,
          row,
          values,
          manifests[provider].webhookMode === "live" &&
            !!row.webhook_id &&
            (!push || rebind || row.folder_id !== options.folderId),
        );
      } else {
        const now = Date.now(),
          insert = { ...binding, ...values, created_at: now, updated_at: now };
        await env.DB.prepare(
          `INSERT INTO recorder_connections (${Object.keys(insert)}) VALUES (${Object.keys(insert).map(() => "?")})`,
        )
          .bind(...Object.values(insert))
          .run();
      }
    } catch (e) {
      if (
        manifests[provider].storageFiles &&
        e instanceof Error &&
        e.message.includes("UNIQUE constraint failed: recorder_connections.user_id")
      )
        throw stale();
      if (
        attempt < 2 &&
        e instanceof Error &&
        /UNIQUE constraint failed: recorder_connections\.(id|webhook_id)/.test(e.message)
      )
        continue;
      throw e;
    }
    const result = await owned(env, id, user.id);
    if (result.revision !== (row?.revision ?? 0) + 1) throw stale();
    return { connection: summary(env, result), ...issuance };
  }
}
export async function rotate(env: Env, r: Row, origin: string) {
  if (!r.webhook_id) throw new RecorderError(409, "push_disabled", "Enable webhooks first.");
  const webhookUrl = requireCallback(env, origin, r.provider, r.webhook_id);
  const ring = await keyring(env),
    previous = await readSecret(env, r, "webhook_secret"),
    webhookSecret = proof();
  const before = await seal(ring, r, "previous_webhook_secret", previous),
    after = await seal(ring, r, "webhook_secret", webhookSecret);
  const rotatedAt = Date.now();
  await update(env, r, {
    ...columns("previous_webhook_secret", before),
    ...columns("webhook_secret", after),
    rotated_at: rotatedAt,
  });
  return { webhookUrl, webhookSecret, rotatedAt, previousValidUntil: rotatedAt + grace };
}

export async function disconnect(env: Env, r: Row) {
  // Check the same owned revision for every statement before deleting it last.
  const match = "id=?1 AND user_id=?2 AND revision=?3";
  const dependent = `source_id=?1 AND user_id=?2 AND EXISTS (SELECT 1 FROM recorder_connections WHERE ${match})`;
  const sql = (q: string) => env.DB.prepare(q).bind(r.id, r.user_id, r.revision);
  const [, jobs, captures, removed] = await env.DB.batch<{ id: string; operation: string }>([
    sql(`DELETE FROM recorder_checkpoints WHERE ${dependent}`),
    sql(`UPDATE recorder_jobs SET state='failed',input=NULL,result='{"code":"disconnected","retryable":false}'
      WHERE ${dependent} AND state IN ('queued','running') RETURNING id,operation`),
    sql(
      `UPDATE recorder_sessions SET state='expired' WHERE ${dependent} AND state IN ('open','sealed') RETURNING id`,
    ),
    sql(`DELETE FROM recorder_connections WHERE ${match} RETURNING id`),
  ]);
  if (!removed!.results.length) throw stale();
  for (const job of jobs!.results) if (job.operation === "event") await env.FILES.delete(staging(job.id));
  for (const c of captures!.results) await discard(env, c.id);
}

export async function maintenance(env: Env, now = Date.now()) {
  const { DB } = env,
    counts = { rewrapped: 0, skipped: 0, failed: 0 };
  await DB.prepare(
    `UPDATE recorder_connections SET ${assignments(clearPrevious)} WHERE id IN
    (SELECT id FROM recorder_connections WHERE rotated_at<? ORDER BY rotated_at LIMIT 50)`,
  )
    .bind(...Object.values(clearPrevious), now - grace)
    .run();
  const ring = await keyring(env).catch(() => null);
  if (!ring) return counts;
  // Bound failed attempts as well as writes. Resume after the last row tried,
  // even if it couldn't be decrypted. Wrap at the end of the ID range.
  let cursor =
    (await DB.prepare("SELECT last_id FROM recorder_maintenance WHERE singleton=1").first<string>(
      "last_id",
    )) ?? "";
  for (let page = 0; page < 2 && counts.rewrapped < 25; page++) {
    const rows = await DB.prepare(
      `SELECT * FROM recorder_connections WHERE id>? AND
      (${purposes.map((p) => p + "_key_id<>?").join(" OR ")}) ORDER BY id LIMIT 25`,
    )
      .bind(cursor, ...purposes.map(() => ring.active))
      .all<Row & Encrypted>();
    for (const row of rows.results)
      try {
        cursor = row.id;
        const before: Columns = {},
          after: Columns = {};
        for (const p of purposes) {
          const value = envelope(row, p);
          if (value.keyId === null || value.keyId === ring.active) continue;
          Object.assign(before, columns(p, value));
          Object.assign(after, columns(p, await seal(ring, row, p, await decrypt(ring, row, p))));
        }
        const result = await DB.prepare(
          `UPDATE recorder_connections SET ${assignments(after)} WHERE id=? AND user_id=? AND revision=?
        AND ${Object.keys(before)
          .map((k) => k + "=?")
          .join(" AND ")}`,
        )
          .bind(...Object.values(after), row.id, row.user_id, row.revision, ...Object.values(before))
          .run();
        if (result.meta.changes) counts.rewrapped++;
        else counts.skipped++;
        if (counts.rewrapped === 25) break;
      } catch {
        counts.failed++;
      }
    if (rows.results.length < 25 && counts.rewrapped < 25) {
      cursor = "";
      break;
    }
  }
  await DB.prepare("UPDATE recorder_maintenance SET last_id=? WHERE singleton=1").bind(cursor).run();
  return counts;
}
