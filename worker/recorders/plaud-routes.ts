import { Hono } from "hono";
import { type App } from "../http";
import { RecorderError, recorderError } from "./body";
import { completePlaudOAuth, startPlaudOAuth } from "./plaud-oauth";
import { disconnectPlaudOAuth } from "./plaud-sync";
import { triggerPlaudSync } from "./sync";
import { managementBody } from "./validation";

export const plaudRoutes = new Hono<App>().basePath("/integrations/plaud");
plaudRoutes.onError(recorderError);

plaudRoutes.post("/start", async (c) => {
  const origin = new URL(c.req.url).origin;
  const payload = c.req.raw.body ? await managementBody(c.req.raw) : {};
  const result = await startPlaudOAuth(c.env, c.var.user, origin, payload);
  return c.json(result);
});

plaudRoutes.get("/callback", async (c) => {
  const url = new URL(c.req.url);
  const origin = url.origin;
  try {
    const { connectionId, reconnected } = await completePlaudOAuth(c.env, c.var.user, origin, {
      code: c.req.query("code") ?? undefined,
      state: c.req.query("state") ?? undefined,
      error: c.req.query("error") ?? undefined,
      errorDescription: c.req.query("error_description") ?? undefined,
    });
    await triggerPlaudSync(c.env, c.var.user, connectionId, { skipRateLimit: true }).catch(() => undefined);
    const dest = new URL("/recorders", origin);
    dest.searchParams.set("plaud", reconnected ? "reconnected" : "connected");
    dest.searchParams.set("id", connectionId);
    return c.redirect(dest.pathname + dest.search, 302);
  } catch (error) {
    const dest = new URL("/recorders", origin);
    dest.searchParams.set("plaud", "error");
    const reason = error instanceof RecorderError ? error.code : "oauth_error";
    dest.searchParams.set("reason", reason);
    return c.redirect(dest.pathname + dest.search, 302);
  }
});

plaudRoutes.post("/:id/sync", async (c) => {
  const result = await triggerPlaudSync(c.env, c.var.user, c.req.param("id"));
  return c.json(result, 202);
});

plaudRoutes.post("/:id/disconnect", async (c) => {
  await disconnectPlaudOAuth(c.env, c.var.user, c.req.param("id"));
  return c.body(null, 204);
});
