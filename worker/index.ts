import { knowledge, syncKnowledge } from "./knowledge";
import { assistantKeys, mcp } from "./mcp";
import { commands, discord } from "./discord";
import { runnerApi, runners } from "./runners";
export { Dispatch } from "./dispatch";
import {
  RecorderError,
  bridgeHeader,
  hooks,
  plaudReturn,
  plaudRoutes,
  pollPlaudConnections,
  recorders,
  cleanup,
  uploads,
} from "./recorders";
import { type ErrorHandler, Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { Session } from "../shared/accounts";
import { hasAi } from "./ai";
import { aiSettings } from "./aiSettings";
import { describe, loadConfig } from "./aiConfig";
import { effectiveRoute, languageFeatures, type Feature, type LanguageFeature } from "../shared/aiSettings";
import { analytics } from "./analytics";
import { ask } from "./ask";
import { COOKIE, missingSettings, passwordMatches, startSession, usesAccess, whoIs } from "./auth";
import { calendar, calendarApps, dispatchScheduledBots } from "./calendar";
import { enqueue } from "./jobs";
import { events } from "./events";
import { type App, bad, json, signedIn, text } from "./http";
import { library } from "./library";
import { usesMail } from "./mail";
import { meetings } from "./meetings";
import { templates } from "./minutes";
import { bookmarkKinds } from "./notes";
import { people } from "./people";
import { speechEngine } from "./providers";
import { projects } from "./projects";
import { publicLinks, publicPages } from "./public";
import { resources } from "./resources";
import { rules, sweep } from "./rules";
import { vocabulary } from "./words";
import { getWorkspace, workspace } from "./workspace";

export { PlaudTokenLock, SyncRecorders } from "./recorders";
export { ProcessMeeting } from "./process";
export { TranslateMeeting } from "./words";

const app = new Hono<App>().basePath("/api");

app.use(secureHeaders());
const failed: ErrorHandler<App> = (e, c) => {
  if (e instanceof HTTPException)
    return c.json({ error: e.message, code: e instanceof RecorderError ? e.code : undefined }, e.status);
  console.error(e);
  return c.json({ error: "Something went wrong on the server." }, 500);
};
app.onError(failed);
app.notFound((c) => c.json({ error: "Not found." }, 404));
app.use("/recorders/*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});
app.use("/integrations/plaud/*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});
app.route("/", hooks);
app.route("/", plaudReturn);

// Other sites cannot add this header without permission, so they cannot make a signed-in browser change anything here.
app.use(async (c, next) => {
  if (c.req.method !== "GET" && !c.req.header("x-requested-with"))
    throw bad("Missing X-Requested-With header.");
  await next();
});

app.route("/", uploads);
app.use(async (c, next) => {
  if (c.req.header(bridgeHeader) !== undefined)
    throw new RecorderError(403, "bridge_scope", "Bridge tokens only authorize recorder uploads.");
  await next();
});

app.get("/session", async (c) => {
  const user = await whoIs(c),
    access = usesAccess(c.env),
    me = user && {
      id: user.id,
      name: user.name,
      email: user.email,
      picture: user.picture,
      settings: user.settings,
    };
  const settings = user ? describe(c.env, await loadConfig(c.env)) : null;
  const active = (f: Feature) => {
    if (!settings) return undefined;
    const route = effectiveRoute(settings, f);
    return route && settings.connections.some((conn) => conn.id === route.connection) ? route : undefined;
  };
  const aiFeatures = user
    ? (Object.fromEntries(languageFeatures.map((f) => [f, !!active(f)])) as Record<LanguageFeature, boolean>)
    : undefined;
  const speech = active("speech");
  return c.json<Session>({
    signedIn: user !== null,
    missing: missingSettings(c.env),
    access,
    accounts: access,
    admin: user?.admin ?? false,
    firstAdmin: Boolean(c.env.ADMIN_EMAIL),
    summaries: aiFeatures?.minutes ?? hasAi(c.env),
    aiFeatures,
    model: active("ask")?.model.split("/").pop() ?? null,
    speech: speech ? (speech.connection === "workers" ? "cloudflare" : "elevenlabs") : speechEngine(c.env),
    liveSpeech: user ? !!active("live") : undefined,
    speechModel: speech?.model,
    mail: access && usesMail(c.env),
    calendars: user?.personal ? calendarApps(c.env) : [],
    me,
    workspace: user && (await getWorkspace(c.env.DB)),
  });
});
app.post("/login", async (c) => {
  if (usesAccess(c.env)) throw bad("This site signs people in with Cloudflare Access.");
  if (!c.env.APP_PASSWORD) throw bad("Set APP_PASSWORD on the server first.", 503);
  const { success } = await c.env.LOGIN_LIMIT.limit({ key: c.req.header("cf-connecting-ip") ?? "local" });
  if (!success) throw bad("Too many attempts. Wait a minute and try again.", 429);
  if (!(await passwordMatches(text((await json(c)).password, "Password", 500), c.env.APP_PASSWORD)))
    throw bad("That password is not right.", 401);
  await startSession(c);
  return c.body(null, 204);
});
app.post("/logout", (c) => {
  deleteCookie(c, COOKIE, { path: "/" });
  return c.body(null, 204);
});

// Everything from here on needs a signed-in person.
app.use(signedIn);
app
  .route("/", aiSettings)
  .route("/", assistantKeys)
  .route("/", discord)
  .route("/", runners)
  .route("/", recorders)
  .route("/", plaudRoutes)
  .route("/", people)
  .route("/", publicLinks)
  .route("/", library)
  .route("/", projects)
  .route("/", knowledge)
  .route("/", meetings)
  .route("/", workspace)
  .route("/", templates)
  .route("/", ask)
  .route("/", bookmarkKinds)
  .route("/", vocabulary)
  .route("/", rules)
  .route("/", analytics)
  .route("/", resources)
  .route("/", events)
  .route("/", calendar);

/** The app, and the only pages that open without signing in. */
const site = new Hono<App>();
site.onError(failed as ErrorHandler);
site.all("/mcp", mcp);
site.route("/p/discord", commands).route("/p/runner", runnerApi).route("/", app).route("/p", publicPages);
site.notFound((c) => c.json({ error: "Not found." }, 404));
export default Object.assign(site, {
  scheduled: (event: ScheduledController, env: Env) =>
    event.cron === "*/5 * * * *"
      ? Promise.all([syncKnowledge(env), dispatchScheduledBots(env, enqueue)]).then(() => undefined)
      : event.cron === "*/15 * * * *"
        ? pollPlaudConnections(env).then(() => undefined)
        : Promise.all([sweep(env), cleanup(env)]).then(() => undefined),
});
