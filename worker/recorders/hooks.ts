import { hasWebhook, manifests } from "../../shared/recorders/catalog";
import { type Context, Hono } from "hono";
import { bounded } from "../../shared/recorders/http";
import { field, object } from "../../shared/recorders/normalize";
import { omiRecording } from "../../shared/recorders/providers/omi/adapter";
import { pocketEvent, verifyPocket } from "../../shared/recorders/providers/pocket/adapter";
import { passwordMatches } from "../auth";
import { bad } from "../http";
import { invalidHook as denied, limited, parse, recorderError } from "./body";
import { principal, sources, type Source } from "./config";
import { webhookSource } from "./connections";
import { inGrace } from "./crypto";
import { append, liveLines } from "./live";
import { current, digest } from "./store";
import { enqueue } from "./sync";

type Hooks = { Bindings: Env };
export const hooks = new Hono<Hooks>();
hooks.onError(recorderError);

const identity = (v: unknown) =>
  typeof v === "string" ? v : v && typeof v === "object" ? object(v).id : undefined;
type Event = "pocket" | "memory" | "day" | "audio" | "transcript";

async function accept(c: Context<Hooks>, event: Event) {
  const id = c.req.param("source"),
    provider = event === "pocket" ? "pocket" : "omi";
  const { success } = await c.env.RECORDER_LIMIT.limit({
    key: "hook/" + (id ?? provider) + "/" + (c.req.header("cf-connecting-ip") ?? "local"),
  });
  if (!success) throw limited();
  const canonical = c.req.path.startsWith("/api/hooks/recorders/");
  const candidates =
    canonical && id && id.length > 64
      ? [await webhookSource(c.env, provider, id)]
      : sources(c.env).filter((s) => (!id || s.id === id) && hasWebhook(provider, s.paths));
  let s = candidates[0];
  if (candidates.length !== 1 || !s) throw denied();
  const verified = async (source: Source, check: (candidate: string) => Promise<boolean>) => {
    const secret = source.secrets[manifests[provider].webhookSecret!]!;
    const old = source.secrets.PREVIOUS_WEBHOOK_SECRET,
      rotatedAt = Number(source.secrets.ROTATED_AT);
    const [valid, previous] = await Promise.all([check(secret), old && check(old)]);
    if (valid) return true;
    if (!previous || !inGrace(Date.now() - rotatedAt)) return false;
    if (source.webhook) source.webhook.previousAt = rotatedAt;
    return true;
  };
  const token = c.req.header("X-OpenMimi-Webhook-Token");
  const omiProof = (candidate: string) => passwordMatches(token!, candidate);
  const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (provider === "omi") {
    if (!token || !(await verified(s, omiProof))) throw denied();
    const uids = c.req.queries("uid") ?? [];
    if ((s.ingestRevision || event !== "day" || uids.length) && (uids.length !== 1 || uids[0] !== s.uid))
      throw denied();
  }
  if (
    provider === "pocket" &&
    (!c.req.header("X-HeyPocket-Timestamp") || !c.req.header("X-HeyPocket-Signature"))
  )
    throw denied();
  const raw = await bounded(c.req.raw.body, event === "audio" ? 1048576 : undefined);
  // Never carry the pre-body proof snapshot across a slow delivery. A new
  // destination must not inherit a delivery sent to the old configuration.
  if (s.webhook) {
    const fresh = await webhookSource(c.env, provider, s.webhook.id);
    if (fresh.id !== s.id || fresh.ingestRevision !== s.ingestRevision) throw denied();
    s = fresh;
  }
  if (provider === "pocket") {
    const verify = (secret: string) =>
      verifyPocket(
        secret,
        c.req.header("X-HeyPocket-Timestamp") ?? "",
        c.req.header("X-HeyPocket-Signature") ?? "",
        raw,
      );
    if (!(await verified(s, verify))) throw denied();
  } else if (!(await verified(s, omiProof))) throw denied();
  await current(c.env, await principal(c.env, s), s);
  if (type !== (event === "audio" ? "application/octet-stream" : "application/json"))
    throw bad("Invalid webhook content type.");
  if (event === "audio" || event === "transcript") {
    if ((c.req.queries("session_id")?.length ?? 0) > 1) throw bad("Ambiguous session.");
    if (
      event === "audio" &&
      (c.req.queries("sample_rate")?.length !== 1 || c.req.query("sample_rate") !== "16000")
    )
      throw bad("Expected 16 kHz PCM.");
    if (event === "transcript") liveLines(parse(raw));
    const saved = await append(
      c.env,
      s,
      event,
      c.req.query("session_id"),
      raw,
      c.req.header("X-Delivery-Id"),
    );
    return c.body(null, saved ? 202 : 204);
  }
  const value = object(parse(raw));
  if (
    provider === "pocket" &&
    (identity(value.user) !== s.uid || (s.organization && identity(value.organization) !== s.organization))
  )
    throw denied();
  const record =
    event === "pocket"
      ? pocketEvent(value)
      : omiRecording(value, event === "day" ? "daily-summaries" : "conversations");
  if (!record) return c.body(null, 204);
  const receipt = await digest([event, field(record.externalId), value]);
  const job = await enqueue(c.env, s, { operation: "event" }, record, receipt);
  return c.body(null, job ? 202 : 204);
}
hooks.post("/hooks/recorders/pocket", (c) => accept(c, "pocket"));
hooks.post("/hooks/recorders/omi", (c) => accept(c, "memory"));
hooks.post("/hooks/recorders/omi/:source", (c) => accept(c, "memory"));
for (const prefix of ["/hooks/recorders", "/recorders/hooks"]) {
  hooks.post(prefix + "/pocket/:source", (c) => accept(c, "pocket"));
  for (const event of ["memory", "transcript", "audio", "day"] as const)
    hooks.post(prefix + "/omi/:source/" + event, (c) => accept(c, event));
}
