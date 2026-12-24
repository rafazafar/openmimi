import { type Context, Hono } from "hono";
import { bounded } from "../../shared/recorders/http";
import { field, object } from "../../shared/recorders/normalize";
import { omiRecording } from "../../shared/recorders/omi";
import { pocketEvent, verifyPocket } from "../../shared/recorders/pocket";
import { passwordMatches } from "../auth";
import { bad } from "../http";
import { parse, recorderError } from "./body";
import { principal, source } from "./config";
import { digest } from "./store";
import { append, liveLines } from "./live";
import { enqueue } from "./sync";

type Hooks = { Bindings: Env };
export const hooks = new Hono<Hooks>();
hooks.onError(recorderError);
const denied = () => bad("Invalid webhook proof.", 401);
const identity = (v: unknown) => typeof v === "string" ? v : v && typeof v === "object" ? object(v).id : undefined;
type Event = "pocket" | "memory" | "day" | "audio" | "transcript";

async function accept(c: Context<Hooks>, event: Event) {
  const id = c.req.param("source")!, provider = event === "pocket" ? "pocket" : "omi";
  const { success } = await c.env.RECORDER_LIMIT.limit({ key: id + "/" + (c.req.header("cf-connecting-ip") ?? "local") });
  if (!success) throw bad("Too many deliveries.", 429);
  const s = source(c.env, id);
  if (!s.paths.includes(provider + "-push")) throw denied();
  const old = s.secrets.PREVIOUS_WEBHOOK_SECRET, age = Date.now() - Number(s.secrets.ROTATED_AT);
  const previous = old && age >= 0 && age <= 300000 ? old : undefined;
  const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (provider === "omi") {
    const token = c.req.header("X-OpenMimi-Webhook-Token");
    if (!token || !(await passwordMatches(token, s.secrets.OMI_WEBHOOK_SECRET!) || (previous && await passwordMatches(token, previous)))) throw denied();
    const uids = c.req.queries("uid") ?? [];
    if ((event !== "day" || uids.length) && (uids.length !== 1 || uids[0] !== s.uid)) throw denied();
  }
  if (provider === "pocket" && (!c.req.header("X-HeyPocket-Timestamp") || !c.req.header("X-HeyPocket-Signature"))) throw denied();
  const raw = await bounded(c.req.raw.body, event === "audio" ? 1048576 : undefined);
  if (provider === "pocket") {
    const verify = (secret: string) => verifyPocket(secret, c.req.header("X-HeyPocket-Timestamp") ?? "", c.req.header("X-HeyPocket-Signature") ?? "", raw);
    if (!await verify(s.secrets.POCKET_WEBHOOK_SECRET!) && !(previous && await verify(previous))) throw denied();
  }
  await principal(c.env, s);
  if (type !== (event === "audio" ? "application/octet-stream" : "application/json")) throw bad("Invalid webhook content type.");
  if (event === "audio" || event === "transcript") {
    if ((c.req.queries("session_id")?.length ?? 0) > 1) throw bad("Ambiguous session.");
    if (event === "audio" && (c.req.queries("sample_rate")?.length !== 1 || c.req.query("sample_rate") !== "16000")) throw bad("Expected 16 kHz PCM.");
    if (event === "transcript") liveLines(parse(raw));
    const saved = await append(c.env, s, event, c.req.query("session_id"), raw, c.req.header("X-Delivery-Id"));
    return c.body(null, saved ? 202 : 204);
  }
  const value = object(parse(raw));
  if (provider === "pocket" && (identity(value.user) !== s.uid || (s.organization && identity(value.organization) !== s.organization))) throw denied();
  const record = event === "pocket" ? pocketEvent(value) : omiRecording(value, event === "day" ? "daily-summaries" : "conversations");
  if (!record) return c.body(null, 204);
  const receipt = await digest([event, field(record.externalId), value]);
  const job = await enqueue(c.env, s, { operation: "event" }, record, receipt);
  return c.body(null, job ? 202 : 204);
}
for (const prefix of ["/hooks/recorders", "/recorders/hooks"]) {
  hooks.post(prefix + "/pocket/:source", (c) => accept(c, "pocket"));
  for (const event of ["memory", "transcript", "audio", "day"] as const) hooks.post(prefix + "/omi/:source/" + event, (c) => accept(c, event));
}
