import { type Context, Hono } from "hono";
import { credentialKeys, type Failure } from "../../shared/recorders/connections";
import { essentialTools } from "../../shared/recorders/essential";
import { bounded } from "../../shared/recorders/http";
import { mcp, mcpHttp } from "../../shared/recorders/mcp";
import { check } from "../../shared/recorders/normalize";
import { onemiraTools } from "../../shared/recorders/onemira";
import { PLAUD_MCP, plaudTools } from "../../shared/recorders/plaud";
import { type App, bad } from "../http";
import { classify, limited, RecorderError, recorderError, stale } from "./body";
import { cloud, type Source } from "./config";
import { disconnect, listConnections, owned, readSecret, resolveSource, rotate, save, summary, update } from "./connections";
import { proof, tokenHash } from "./crypto";
import { destination, managementBody, validate } from "./validation";

async function probe(s: Source, request: AbortSignal) {
  const signal = AbortSignal.any([request, AbortSignal.timeout(10000)]);
  if (s.provider === "comu" || s.provider === "pocket" || s.provider === "omi") {
    const adapter = cloud(s);
    try {
      const page = await adapter.list!({ limit: 1, kind: s.provider === "omi" ? "conversations" : "recordings" }, signal);
      check(page.items.length <= 1);
    } finally { await adapter.close?.(); }
    return;
  }
  const tools = s.provider === "plaud" ? plaudTools : s.provider === "onemira" ? onemiraTools : essentialTools(s.tools!);
  const port = mcpHttp(s.endpoint ?? PLAUD_MCP, s.secrets[credentialKeys[s.provider]!]!, (url, init) => fetch(url, { ...init, signal }));
  const client = mcp(port, tools, { requireReadOnly: s.provider === "essential" });
  try {
    for (const name of tools) if (s.provider !== "onemira" || name !== "mira_session_read") check(await client.has(name, signal));
  } finally { await client.close(); }
}
export const management = new Hono<App>();
management.onError(recorderError);
management.get("/", async (c) => c.json(await listConnections(c.env, c.var.user)));
management.post("/connections", async (c) => c.json(await save(c.env, c.var.user, new URL(c.req.url).origin, await managementBody(c.req.raw)), 201));
const path = "/connections/:id";
async function empty(req: Request) {
  // A browser DELETE with Content-Length: 0 can still have a body stream.
  if (req.body && (await bounded(req.body, 65536)).length) throw bad("Unexpected request body.");
}
management.patch(path, async (c) => {
  const row = await owned(c.env, c.req.param("id"), c.var.user.id);
  return c.json(await save(c.env, c.var.user, new URL(c.req.url).origin, await managementBody(c.req.raw), row));
});
management.post(`${path}/test`, async (c) => {
  const { env } = c, user = c.var.user, origin = new URL(c.req.url).origin;
  const row = await owned(env, c.req.param("id"), user.id);
  await managementBody(c.req.raw, true);
  if (!(await env.RECORDER_LIMIT.limit({ key: "test/" + user.id })).success) throw limited();
  const connection = summary(env, row);
  async function status(error: Failure | null) {
    const result = await env.DB.prepare("UPDATE recorder_connections SET status=?,last_error=? WHERE id=? AND user_id=? AND revision=?")
      .bind(error ? "error" : "ready", error, row.id, row.user_id, row.revision).run();
    if (!result.meta.changes) throw stale();
  }
  try {
    validate({ label: row.label, options: connection.options }, [env.APP_URL, origin], connection);
    await destination(env.DB, user, row.folder_id);
    if (row.webhook_id) await readSecret(env, row, "webhook_secret");
    if (connection.cloud) await probe(await resolveSource(env, row.id, user.id, "cloud", origin,
      { provider: row.provider, ingestRevision: row.ingest_revision }), c.req.raw.signal);
  } catch (e) {
    const failure = classify(e);
    if (failure === "configuration_changed") throw stale();
    await status(failure);
    if (e instanceof RecorderError) throw e;
    throw new RecorderError(502, failure, failure === "reconnect" ? "Reconnect the recorder." :
      failure === "unsupported" ? "Incompatible recorder response." : "Recorder temporarily unavailable.");
  }
  await status(null);
  return c.json({ ok: true, checked: connection.cloud ? "vendor" : "configuration", connection: { ...connection, status: "ready", lastError: null } });
});
async function confirmed(c: Context<App>) {
  const row = await owned(c.env, c.req.param("id")!, c.var.user.id);
  if (c.req.header("If-Match") !== `"${row.revision}"`) throw stale();
  return row;
}
management.post(`${path}/rotate-webhook`, async (c) => {
  const row = await confirmed(c);
  await managementBody(c.req.raw, true);
  return c.json(await rotate(c.env, row, new URL(c.req.url).origin));
});
management.post(`${path}/bridge-token`, async (c) => {
  const row = await confirmed(c);
  const body = await managementBody(c.req.raw);
  if (Object.keys(body).length !== 1 || typeof body.replace !== "boolean") throw bad("Specify whether to replace a bridge token.");
  if (body.replace !== !!row.has_token) throw stale();
  if (!summary(c.env, row).bridgeEligible) throw new RecorderError(409, "bridge_disabled", "Enable a local bridge path first.");
  const bridgeToken = "omb_" + proof(), bridgeTokenCreatedAt = Date.now();
  await update(c.env, row, { bridge_token_hash: await tokenHash(bridgeToken), bridge_token_created_at: bridgeTokenCreatedAt });
  return c.json({ bridgeToken, bridgeTokenCreatedAt });
});
management.delete(`${path}/bridge-token`, async (c) => {
  const row = await confirmed(c);
  await empty(c.req.raw);
  await update(c.env, row, { bridge_token_hash: null, bridge_token_created_at: null });
  return c.body(null, 204);
});
management.delete(path, async (c) => {
  const row = await confirmed(c);
  await empty(c.req.raw);
  await disconnect(c.env, row);
  return c.body(null, 204);
});
