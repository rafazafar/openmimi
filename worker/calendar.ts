import * as queries from "./repositories/calendar";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  CALENDAR_MODES,
  type CalendarAccount,
  type CalendarChoice,
  type CalendarEvent,
  type CalendarMode,
  type CalendarProvider,
  type CalendarRule,
  type CalendarView,
  findCall,
  isCalendar,
  matchCalendarRule,
  MAX_CALENDAR_RULES,
  MAX_CHOSEN,
  type Outcome,
  safeLink,
  serviceOf,
} from "../shared/calendar";
import { meetLink, type Call } from "../shared/runner";
import type { Language } from "../shared/meetings";
import { reach } from "./access";
import type { User } from "./auth";
import { type App, bad, changedOne, json, text } from "./http";
import { needFolder } from "./library";
import { pickTemplate } from "./minutes";

type Found = Omit<CalendarEvent, "record">;
type Listed = Omit<CalendarChoice, "on">;
type Client = { id: string; secret: string };
type Provider = {
  /** The app registered with the provider, if this server has one. */
  app(env: Env): Client | null;
  authorize(env: Env): string;
  token(env: Env): string;
  scope: string;
  /** The calendar scope that must have been granted. */ needs: string;
  /** The scope for seeing which calendars there are. */ lists: string;
  extra: Record<string, string>;
  calendars(accessToken: string): Promise<Listed[]>;
  /** The events of one calendar. null is the main one. */
  events(accessToken: string, calendar: string | null, from: number, to: number): Promise<Found[]>;
  revoke?(refreshToken: string): Promise<unknown>;
};

/** The provider no longer honours what was granted, so only connecting again helps. */
class Expired extends Error {}
/** Deleted, or no longer shared. */
class Gone extends Error {}
const ask = (url: string, init: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
async function get<T>(url: string, accessToken: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await ask(url, { headers: { authorization: `Bearer ${accessToken}`, ...headers } });
  if (res.status === 401) throw new Expired();
  if (res.status === 404) throw new Gone("Not found");
  if (!res.ok) throw new Error(`The calendar request returned ${res.status}`);
  return (await res.json()) as T;
}
const event = (
  provider: CalendarProvider,
  id: string,
  title: string | undefined,
  start: string,
  end: string,
  join: string | null,
  page: unknown,
): Found => ({
  id: `${provider}:${id}`,
  title: title?.trim() ?? "",
  start: Date.parse(start),
  end: Date.parse(end),
  join,
  service: join && serviceOf(join),
  page: safeLink(page),
});

type GoogleEvent = {
  id: string;
  status?: string;
  summary?: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
  htmlLink?: string;
  hangoutLink?: string;
  location?: string;
  description?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  attendees?: { self?: boolean; responseStatus?: string }[];
};
type GoogleCalendar = { id: string; summary?: string; summaryOverride?: string; primary?: boolean };
type GraphCalendar = { id: string; name?: string; isDefaultCalendar?: boolean };
type GraphEvent = {
  id: string;
  subject?: string;
  start: { dateTime: string };
  end: { dateTime: string };
  isAllDay?: boolean;
  isCancelled?: boolean;
  responseStatus?: { response?: string };
  webLink?: string;
  location?: { displayName?: string };
  onlineMeeting?: { joinUrl?: string } | null;
  onlineMeetingUrl?: string | null;
};
const tenant = (env: Env) =>
  `https://login.microsoftonline.com/${encodeURIComponent(env.MICROSOFT_TENANT || "common")}/oauth2/v2.0`;
const PROVIDERS: Record<CalendarProvider, Provider> = {
  google: {
    app: (env) =>
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET }
        : null,
    authorize: () => "https://accounts.google.com/o/oauth2/v2/auth",
    token: () => "https://oauth2.googleapis.com/token",
    scope:
      "openid email https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    needs: "https://www.googleapis.com/auth/calendar.events.readonly",
    lists: "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    extra: { access_type: "offline", prompt: "consent" },
    calendars: async (accessToken) => {
      // Below reader, events have no title.
      const query = new URLSearchParams({
        minAccessRole: "reader",
        maxResults: "250",
        fields: "items(id,summary,summaryOverride,primary)",
      });
      const { items = [] } = await get<{ items?: GoogleCalendar[] }>(
        `https://www.googleapis.com/calendar/v3/users/me/calendarList?${query}`,
        accessToken,
      );
      return items.map((c) => ({
        id: c.id,
        name: c.summaryOverride || c.summary || c.id,
        main: c.primary === true,
      }));
    },
    events: async (accessToken, calendar, from, to) => {
      const query = new URLSearchParams({
        singleEvents: "true",
        orderBy: "startTime",
        timeMin: new Date(from).toISOString(),
        timeMax: new Date(to).toISOString(),
        maxResults: "500",
        eventTypes: "default",
        fields:
          "items(id,status,summary,start,end,htmlLink,hangoutLink,location,description,conferenceData/entryPoints,attendees(self,responseStatus))",
      });
      const { items = [] } = await get<{ items?: GoogleEvent[] }>(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar ?? "primary")}/events?${query}`,
        accessToken,
      );
      // All-day events have a date and no time.
      return items.flatMap((e) =>
        !e.start?.dateTime ||
        !e.end?.dateTime ||
        e.status === "cancelled" ||
        e.attendees?.some((a) => a.self && a.responseStatus === "declined")
          ? []
          : [
              event(
                "google",
                e.id,
                e.summary,
                e.start.dateTime,
                e.end.dateTime,
                safeLink(e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri) ??
                  safeLink(e.hangoutLink) ??
                  findCall([e.location, e.description]),
                e.htmlLink,
              ),
            ],
      );
    },
    revoke: (refreshToken) =>
      ask("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        body: new URLSearchParams({ token: refreshToken }),
      }),
  },
  microsoft: {
    app: (env) =>
      env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET
        ? { id: env.MICROSOFT_CLIENT_ID, secret: env.MICROSOFT_CLIENT_SECRET }
        : null,
    authorize: (env) => `${tenant(env)}/authorize`,
    token: (env) => `${tenant(env)}/token`,
    scope: "openid email profile offline_access Calendars.ReadBasic",
    needs: "Calendars.ReadBasic",
    lists: "Calendars.ReadBasic",
    extra: { prompt: "select_account" },
    calendars: async (accessToken) => {
      const { value = [] } = await get<{ value?: GraphCalendar[] }>(
        "https://graph.microsoft.com/v1.0/me/calendars?$select=id,name,isDefaultCalendar&$top=100",
        accessToken,
      );
      return value.map((c) => ({ id: c.id, name: c.name || c.id, main: c.isDefaultCalendar === true }));
    },
    events: async (accessToken, calendar, from, to) => {
      const query = new URLSearchParams({
        startDateTime: new Date(from).toISOString(),
        endDateTime: new Date(to).toISOString(),
        $top: "500",
        $orderby: "start/dateTime",
        $select:
          "id,subject,start,end,isAllDay,isCancelled,responseStatus,webLink,location,onlineMeeting,onlineMeetingUrl",
      });
      const { value = [] } = await get<{ value?: GraphEvent[] }>(
        `https://graph.microsoft.com/v1.0/me/${calendar === null ? "" : `calendars/${encodeURIComponent(calendar)}/`}calendarView?${query}`,
        accessToken,
        { prefer: 'outlook.timezone="UTC"' },
      );
      // Graph leaves the zone off the times it gives in UTC.
      return value.flatMap((e) =>
        e.isAllDay || e.isCancelled || e.responseStatus?.response === "declined"
          ? []
          : [
              event(
                "microsoft",
                e.id,
                e.subject,
                `${e.start.dateTime}Z`,
                `${e.end.dateTime}Z`,
                safeLink(e.onlineMeeting?.joinUrl) ??
                  safeLink(e.onlineMeetingUrl) ??
                  findCall([e.location?.displayName]),
                e.webLink,
              ),
            ],
      );
    },
  },
};
/** The calendars this server can connect. */
export const calendarApps = (env: Env) =>
  (Object.keys(PROVIDERS) as CalendarProvider[]).filter((k) => PROVIDERS[k].app(env));

type Tokens = { access_token: string; refresh_token?: string; scope?: string; id_token?: string };
async function requestTokens(
  env: Env,
  p: Provider,
  client: Client,
  grant: Record<string, string>,
): Promise<Tokens> {
  const res = await ask(p.token(env), {
    method: "POST",
    body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...grant }),
  });
  const got = (await res.json().catch(() => null)) as (Partial<Tokens> & { error?: string }) | null;
  // Microsoft asks for the second when an organization's sign-in rules have changed.
  if (got?.error === "invalid_grant" || got?.error === "interaction_required") throw new Expired();
  if (!res.ok || !got?.access_token) throw new Error(`The token request returned ${res.status}`);
  return got as Tokens;
}

/* Refresh tokens are encrypted with a key made from the client secret, so a copy of the database alone opens no calendar. */
const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)),
  bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const base64url = (b: Uint8Array) => base64(b).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
async function cipher(secret: string, owner: string, iv: Uint8Array) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "HKDF", false, [
    "deriveKey",
  ]);
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(),
      info: new TextEncoder().encode("openmimi calendar"),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  // Tied to its owner, so a row copied to somebody else does not open.
  return { key, params: { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(owner) } };
}
async function seal(secret: string, owner: string, token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    { key, params } = await cipher(secret, owner, iv);
  return base64(
    new Uint8Array([
      ...iv,
      ...new Uint8Array(await crypto.subtle.encrypt(params, key, new TextEncoder().encode(token))),
    ]),
  );
}
async function unseal(secret: string, owner: string, sealed: string) {
  const all = bytes(sealed),
    { key, params } = await cipher(secret, owner, all.slice(0, 12));
  return new TextDecoder().decode(await crypto.subtle.decrypt(params, key, all.slice(12)));
}
/** The address the provider says it signed in. The token came straight from it over TLS, so the signature needs no check. */
function addressIn(idToken: string | undefined) {
  try {
    const claims = JSON.parse(
      new TextDecoder().decode(
        bytes((idToken ?? "").split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/")),
      ),
    ) as { email?: string; preferred_username?: string };
    return claims.email ?? claims.preferred_username ?? "";
  } catch {
    return "";
  }
}
/** Providers spell a granted scope with or without the address in front. */
const lastPart = (scope: string) => scope.split("/").at(-1)!.toLowerCase();
const allows = (got: Tokens, scope: string) =>
  (got.scope ?? "").split(" ").map(lastPart).includes(lastPart(scope));

const COOKIE = "openmimi-calendar",
  PATH = "/api/calendar";
const redirectUri = (c: Context<App>, provider: CalendarProvider) =>
  `${new URL(c.req.url).origin}${PATH}/${provider}/callback`;
function named(c: Context<App>) {
  if (!c.var.user.personal) throw bad("Personal accounts need Cloudflare Access.", 403);
  const provider = c.req.param("provider");
  if (!isCalendar(provider)) throw bad("Not found.", 404);
  return { provider, p: PROVIDERS[provider], user: c.var.user };
}

async function connect(c: Context<App>, provider: CalendarProvider, p: Provider): Promise<Outcome> {
  const [state, verifier] = (getCookie(c, COOKIE) ?? "").split("."),
    { code, state: returned, error } = c.req.query(),
    client = p.app(c.env);
  if (error === "access_denied") return "denied";
  if (error || !client || !code || !state || !verifier || returned !== state) return "failed";
  const got = await requestTokens(c.env, p, client, {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri(c, provider),
  });
  // Google lets people untick the calendar and continue.
  if (!got.refresh_token || !allows(got, p.needs)) return "incomplete";
  // Another account has other calendars, so the choice stays only with the same one.
  await queries
    .connect(
      c.env.DB,
      c.var.user.id,
      provider,
      addressIn(got.id_token),
      await seal(client.secret, `${c.var.user.id}/${provider}`, got.refresh_token),
      Date.now(),
    )
    .run();
  return "connected";
}

type Row = { provider: CalendarProvider; email: string; token: string; chosen: string | null };
/** What the provider allows right now, from what was kept when connecting. */
async function open(env: Env, userId: string, row: Row, client: Client): Promise<Tokens> {
  const owner = `${userId}/${row.provider}`;
  const refreshToken = await unseal(client.secret, owner, row.token).catch(() => {
    throw new Expired();
  });
  const got = await requestTokens(env, PROVIDERS[row.provider], client, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  // Only over the token that was just used, so connecting again meanwhile wins.
  if (got.refresh_token && got.refresh_token !== refreshToken)
    await queries
      .refresh(env.DB, await seal(client.secret, owner, got.refresh_token), userId, row.provider, row.token)
      .run();
  return got;
}
const chosenIn = (row: Row) => (row.chosen === null ? null : (JSON.parse(row.chosen) as string[]));
async function readCalendar(
  env: Env,
  userId: string,
  row: Row,
  client: Client,
  from: number,
  to: number,
): Promise<{ account: CalendarAccount; events: Found[] }> {
  const p = PROVIDERS[row.provider],
    account = (state: CalendarAccount["state"]): CalendarAccount => ({
      provider: row.provider,
      email: row.email,
      state,
    });
  try {
    const { access_token } = await open(env, userId, row, client);
    const read = await Promise.all(
      (chosenIn(row) ?? [null]).map((id) =>
        p.events(access_token, id, from, to).catch((e) => {
          if (e instanceof Gone) return [];
          throw e;
        }),
      ),
    );
    // A meeting with a colleague is in both calendars under one id. The first calendar wins.
    return {
      account: account("ok"),
      events: [
        ...new Map(
          read
            .flat()
            .reverse()
            .map((e) => [e.id, e]),
        ).values(),
      ],
    };
  } catch (e) {
    if (e instanceof Expired) return { account: account("expired"), events: [] };
    console.warn("A calendar was not read:", row.provider, e instanceof Error ? e.message : e);
    return { account: account("unreachable"), events: [] };
  }
}

/** The calendars in a connected account, the main one first. null when the access does not cover seeing them, so only connecting again helps. */
async function choices(c: Context<App>): Promise<CalendarChoice[] | null> {
  const { provider, p, user } = named(c),
    client = p.app(c.env);
  const row = await queries.connection(c.env.DB, user.id, provider).first<Row>();
  if (!client || !row) throw bad("Not found.", 404);
  try {
    const got = await open(c.env, user.id, row, client);
    if (!allows(got, p.lists)) return null;
    const chosen = chosenIn(row),
      all = await p.calendars(got.access_token);
    return all
      .map((x) => ({ ...x, on: chosen ? chosen.includes(x.id) : x.main }))
      .sort((a, b) => Number(b.main) - Number(a.main) || a.name.localeCompare(b.name));
  } catch (e) {
    if (e instanceof Expired) return null;
    console.warn("Calendars were not listed:", provider, e instanceof Error ? e.message : e);
    throw bad("Your calendars could not be loaded. Try again.", 502);
  }
}

const isMode = (v: unknown): v is CalendarMode =>
  typeof v === "string" && (CALENDAR_MODES as readonly string[]).includes(v);

type AutoJoinRow = { eventId: string; folderId: string | null; enabled: number };

function enrichEvents(
  events: Found[],
  recorded: Map<string, string>,
  rules: CalendarRule[],
  overrides: Map<string, AutoJoinRow>,
): CalendarEvent[] {
  return events.map((e) => {
    const matched = matchCalendarRule(e.title, rules),
      override = overrides.get(e.id),
      canBot = Boolean(e.join && meetLink(e.join));
    return {
      ...e,
      record: recorded.get(e.id) ?? null,
      folderId: override?.folderId ?? matched?.folderId ?? null,
      template: matched?.template ?? null,
      ruleMode: matched?.mode ?? null,
      autoJoin: canBot ? (override ? override.enabled === 1 : matched?.mode === "bot") : false,
    };
  });
}

export const calendar = new Hono<App>()
  .get("/calendar/rules", async (c) => {
    if (!c.var.user.personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    return c.json((await queries.listRules(c.env.DB, c.var.user.id).all<CalendarRule>()).results);
  })
  .post("/calendar/rules", async (c) => {
    if (!c.var.user.personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    const b = await json(c),
      pattern = text(b.pattern, "Event title match", 120),
      mode = b.mode === undefined ? "remind" : b.mode;
    if (!isMode(mode)) throw bad("Unknown mode.");
    const folderId =
      b.folderId === null || b.folderId === undefined || b.folderId === ""
        ? null
        : text(b.folderId, "Folder", 80);
    if (folderId) needFolder(await reach(c.env.DB, c.var.user), folderId, 2);
    const template = b.template ? await pickTemplate(c.env.DB, c.var.user, b.template) : null;
    if (!folderId && mode === "none") throw bad("Choose a project or an action for this rule.");
    const id = crypto.randomUUID(),
      { meta } = await queries
        .insertRule(
          c.env.DB,
          id,
          c.var.user.id,
          pattern,
          folderId,
          template,
          mode,
          Date.now(),
          MAX_CALENDAR_RULES,
        )
        .run();
    if (!meta.changes) throw bad(`There can be at most ${MAX_CALENDAR_RULES} calendar rules.`);
    return c.json({ id }, 201);
  })
  .patch("/calendar/rules/:id", async (c) => {
    if (!c.var.user.personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    const b = await json(c),
      pattern = b.pattern === undefined ? null : text(b.pattern, "Event title match", 120),
      mode =
        b.mode === undefined
          ? null
          : isMode(b.mode)
            ? b.mode
            : (() => {
                throw bad("Unknown mode.");
              })(),
      folderId =
        b.folderId === undefined
          ? undefined
          : b.folderId === null || b.folderId === ""
            ? null
            : text(b.folderId, "Folder", 80);
    if (folderId) needFolder(await reach(c.env.DB, c.var.user), folderId, 2);
    const template =
      b.template === undefined
        ? undefined
        : b.template
          ? await pickTemplate(c.env.DB, c.var.user, b.template)
          : null;
    changedOne(
      await queries
        .editRule(c.env.DB, c.req.param("id"), c.var.user.id, pattern, folderId, template, mode)
        .run(),
    );
    return c.body(null, 204);
  })
  .delete("/calendar/rules/:id", async (c) => {
    if (!c.var.user.personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    changedOne(await queries.removeRule(c.env.DB, c.req.param("id"), c.var.user.id).run());
    return c.body(null, 204);
  })
  .put("/calendar/autojoin", async (c) => {
    if (!c.var.user.personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    const b = await json(c),
      eventId = text(b.eventId, "Event", 1200);
    if (typeof b.enabled !== "boolean") throw bad("Unknown setting.");
    const folderId =
      b.folderId === null || b.folderId === undefined || b.folderId === ""
        ? null
        : text(b.folderId, "Folder", 80);
    if (folderId) needFolder(await reach(c.env.DB, c.var.user), folderId, 2);
    await queries
      .setAutoJoin(c.env.DB, c.var.user.id, eventId, folderId, Number(b.enabled), Date.now())
      .run();
    return c.body(null, 204);
  })
  .get("/calendar/:provider/calendars", async (c) => c.json(await choices(c)))
  .put("/calendar/:provider/calendars", async (c) => {
    const all = await choices(c),
      { ids } = await json(c);
    // Only what the account really has, because the ids become part of an address.
    const chosen = Array.isArray(ids) && all ? all.filter((x) => ids.includes(x.id)).map((x) => x.id) : [];
    if (!chosen.length) throw bad("Choose at least one calendar.");
    if (chosen.length > MAX_CHOSEN) throw bad(`Choose up to ${MAX_CHOSEN} calendars.`);
    await queries
      .selectCalendars(c.env.DB, JSON.stringify(chosen), c.var.user.id, c.req.param("provider"))
      .run();
    return c.body(null, 204);
  })
  .post("/calendar/:provider/connect", async (c) => {
    const { provider, p, user } = named(c),
      client = p.app(c.env);
    if (!client) throw bad("This calendar is not set up on the server.", 503);
    const state = random(),
      verifier = random();
    // Lax, because the way back is a link from the provider's site.
    setCookie(c, COOKIE, `${state}.${verifier}`, {
      httpOnly: true,
      sameSite: "Lax",
      secure: new URL(c.req.url).protocol === "https:",
      path: PATH,
      maxAge: 600,
    });
    const challenge = base64url(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
    );
    return c.json({
      url: `${p.authorize(c.env)}?${new URLSearchParams({ client_id: client.id, redirect_uri: redirectUri(c, provider), response_type: "code", scope: p.scope, state, code_challenge: challenge, code_challenge_method: "S256", login_hint: user.email!, ...p.extra })}`,
    });
  })
  .get("/calendar/:provider/callback", async (c) => {
    const { provider, p } = named(c);
    const outcome = await connect(c, provider, p).catch((e: unknown): Outcome => {
      console.warn("A calendar was not connected:", provider, e instanceof Error ? e.message : e);
      return "failed";
    });
    deleteCookie(c, COOKIE, { path: PATH });
    return c.redirect(`/events?calendar=${outcome}&with=${provider}`);
  })
  .delete("/calendar/:provider", async (c) => {
    const { provider, p, user } = named(c),
      client = p.app(c.env);
    const sealed = await queries.disconnect(c.env.DB, user.id, provider).first<string>("token");
    // Nobody should wait for the provider, and the row is gone whatever it answers.
    if (sealed && client && p.revoke)
      c.executionCtx.waitUntil(
        unseal(client.secret, `${user.id}/${provider}`, sealed)
          .then(p.revoke)
          .catch((e) =>
            console.warn("A calendar was not revoked:", provider, e instanceof Error ? e.name : e),
          ),
      );
    return c.body(null, 204);
  })
  .get("/calendar", async (c) => {
    const { id, personal } = c.var.user;
    if (!personal) throw bad("Personal accounts need Cloudflare Access.", 403);
    const [from, to] = [c.req.query("from"), c.req.query("to")].map((v) =>
      /^\d{1,14}$/.test(v ?? "") ? Number(v) : NaN,
    ) as [number, number];
    if (!(to > from && to - from <= 31 * 86_400_000)) throw bad("Unknown period.");
    const { results } = await queries.list(c.env.DB, id).all<Row>();
    const read = await Promise.all(
      results.flatMap((row) => {
        const client = isCalendar(row.provider) && PROVIDERS[row.provider].app(c.env);
        return client ? [readCalendar(c.env, id, row, client, from, to)] : [];
      }),
    );
    const events = read.flatMap((r) => r.events).sort((a, b) => a.start - b.start || a.end - b.end);
    const eventIds = JSON.stringify(events.map((e) => e.id));
    // The latest comes last, so it wins.
    const [records, ruleRows, overrideRows] = await Promise.all([
      queries.linkedMeetings(c.env.DB, id, eventIds).all<{ id: string; event: string }>(),
      queries.listRules(c.env.DB, id).all<CalendarRule>(),
      queries.listAutoJoin(c.env.DB, id, eventIds).all<AutoJoinRow>(),
    ]);
    const recorded = new Map(records.results.map((r) => [r.event, r.id])),
      overrides = new Map(overrideRows.results.map((r) => [r.eventId, r]));
    return c.json<CalendarView>({
      accounts: read.map((r) => r.account),
      events: enrichEvents(events, recorded, ruleRows.results, overrides),
      ...(ruleRows.results.length ? { rules: ruleRows.results } : {}),
    });
  });

/** Runs on the 5-minute schedule to dispatch self-hosted bots for upcoming Google Meet events with auto-join enabled. */
export async function dispatchScheduledBots(
  env: Env,
  enqueue: (
    env: Env,
    user: User,
    call: Call,
    folder?: unknown,
    event?: unknown,
    language?: Language,
  ) => Promise<string>,
) {
  const { results: users } = await queries
    .usersWithAutoJoin(env.DB)
    .all<{ id: string; email: string | null; name: string }>();
  if (!users.length) return;
  const now = Date.now(),
    from = now - 2 * 60_000,
    to = now + 6 * 60_000;
  for (const u of users) {
    try {
      const { results: rows } = await queries.list(env.DB, u.id).all<Row>();
      const read = await Promise.all(
        rows.flatMap((row) => {
          const client = isCalendar(row.provider) && PROVIDERS[row.provider].app(env);
          return client ? [readCalendar(env, u.id, row, client, from, to)] : [];
        }),
      );
      const events = read.flatMap((r) => r.events).filter((e) => e.start <= to && e.end > now && e.join);
      if (!events.length) continue;
      const eventIds = JSON.stringify(events.map((e) => e.id));
      const [records, ruleRows, overrideRows] = await Promise.all([
        queries.linkedMeetings(env.DB, u.id, eventIds).all<{ id: string; event: string }>(),
        queries.listRules(env.DB, u.id).all<CalendarRule>(),
        queries.listAutoJoin(env.DB, u.id, eventIds).all<AutoJoinRow>(),
      ]);
      const recorded = new Map(records.results.map((r) => [r.event, r.id])),
        overrides = new Map(overrideRows.results.map((r) => [r.eventId, r]));
      const user: User = {
        id: u.id,
        name: u.name,
        email: u.email,
        picture: null,
        settings: {},
        personal: true,
        admin: false,
      };
      for (const ev of enrichEvents(events, recorded, ruleRows.results, overrides)) {
        if (!ev.autoJoin || ev.record || !ev.join) continue;
        const url = meetLink(ev.join);
        if (!url) continue;
        await enqueue(
          env,
          user,
          { service: "meet", url, locale: "en" },
          ev.folderId ?? undefined,
          { id: ev.id, title: ev.title || "Meeting" },
          "auto",
        ).catch(() => undefined);
      }
    } catch (e) {
      console.error("Scheduled calendar auto-join failed", u.id, e);
    }
  }
}

/** What a new record keeps of the event it was made from. Anything wrong with it is left out, because a long recording must not be lost over it. */
export function eventOf(v: unknown): { id: string; title: string } | null {
  const { id, title } = (v ?? {}) as { id?: unknown; title?: unknown };
  if (typeof id !== "string" || typeof title !== "string" || !title.trim()) return null;
  const at = id.indexOf(":");
  if (!isCalendar(id.slice(0, at)) || !(id.length - at - 1 >= 1 && id.length - at - 1 <= 1100)) return null;
  // Not cut in the middle of a character.
  return {
    id,
    title: title
      .trim()
      .slice(0, 200)
      .replace(/[\uD800-\uDBFF]$/, ""),
  };
}
