import { getCookie, setCookie } from "hono/cookie";
import { proof, tokenHash } from "./crypto";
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
  const state = new URL(result.authorizeUrl).searchParams.get("state")!;
  setCookie(c, "plaud_return", await tokenHash(state), {
    path: "/api/integrations/plaud/finish",
    httpOnly: true,
    secure: origin.startsWith("https:"),
    sameSite: "Strict",
    maxAge: 600,
  });
  return c.json(result);
});

// The cross-site redirect has no Strict cookies. Only the same-site POST can link an account.
export const plaudReturn = new Hono<App>().basePath("/integrations/plaud");
plaudReturn.get("/callback", (c) => {
  const nonce = proof();
  c.header("Referrer-Policy", "no-referrer");
  c.header(
    "Content-Security-Policy",
    `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`,
  );
  return c.html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>OpenMimi · Plaud</title><p>Connecting Plaud…</p>
    <noscript>Enable JavaScript and try again.</noscript>
    <script nonce="${nonce}">
      const params = new URLSearchParams(location.search);
      history.replaceState(null, "", location.pathname);
      fetch("/api/integrations/plaud/finish", {
        method: "POST", redirect: "error",
        headers: {"Content-Type":"application/json","X-Requested-With":"OpenMimi"},
        body: JSON.stringify({code:params.get("code"),state:params.get("state"),error:params.get("error")})
      }).then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error();
        location.replace("/recorders?" + new URLSearchParams(result));
      }).catch(() => location.replace("/recorders?plaud=error&reason=invalid_oauth_state"));
    </script>`);
});

plaudRoutes.post("/finish", async (c) => {
  const origin = new URL(c.req.url).origin;
  const input = await managementBody(c.req.raw);
  if (typeof input.state !== "string" || getCookie(c, "plaud_return") !== (await tokenHash(input.state))) {
    return c.json({ plaud: "error", reason: "invalid_oauth_state" });
  }
  setCookie(c, "plaud_return", "", { path: "/api/integrations/plaud/finish", maxAge: 0 });
  try {
    const { connectionId, reconnected } = await completePlaudOAuth(c.env, c.var.user, origin, {
      code: typeof input.code === "string" ? input.code : undefined,
      state: input.state,
      error: typeof input.error === "string" ? input.error : undefined,
    });
    const queued = await triggerPlaudSync(c.env, c.var.user, connectionId, { skipRateLimit: true }).catch(
      () => null,
    );
    return c.json({
      plaud: queued ? (reconnected ? "reconnected" : "connected") : "pending",
      id: connectionId,
    });
  } catch (error) {
    return c.json({ plaud: "error", reason: error instanceof RecorderError ? error.code : "oauth_error" });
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
