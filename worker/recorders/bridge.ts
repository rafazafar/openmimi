import type { MiddlewareHandler } from "hono";
import { isConnection, localPaths } from "../../shared/recorders/connections";
import { usesAccess } from "../auth";
import { type App, signedIn } from "../http";
import { invalidBridge, limited } from "./body";
import { principal } from "./config";
import { asSource, bridgeRow, resolveSource } from "./connections";
import { sameHash, tokenHash } from "./crypto";

export const bridgeHeader = "X-Recorder-Bridge-Token";
export const authenticate: MiddlewareHandler<App> = async (c, next) => {
  const id = c.req.param("source")!,
    token = c.req.header(bridgeHeader);
  if (token === undefined)
    return signedIn(c, async () => {
      c.set("recorderSource", await resolveSource(c.env, id, c.var.user.id, "metadata"));
      await next();
    });
  if (!isConnection(id) || !/^omb_[\w-]{43}$/.test(token)) throw invalidBridge();
  const key = "bridge/" + id + "/" + (c.req.header("cf-connecting-ip") ?? "local");
  if (!(await c.env.RECORDER_LIMIT.limit({ key })).success) throw limited();
  const row = await bridgeRow(c.env, id);
  if (
    !row?.bridge_token_hash ||
    !sameHash(await tokenHash(token), row.bridge_token_hash) ||
    usesAccess(c.env) === (row.user_id === "everyone")
  )
    throw invalidBridge();
  const source = asSource(row);
  source.paths = localPaths(source.paths, source.local, true).map((p) => p.id);
  if (!source.paths.length) throw invalidBridge();
  source.bridgeHash = row.bridge_token_hash;
  c.set("recorderSource", source);
  c.set("user", await principal(c.env, source));
  await next();
};
