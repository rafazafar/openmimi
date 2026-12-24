import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { type CalendarChoice, type CalendarView, findCall, serviceOf } from "../shared/calendar";
import type { Meeting } from "../shared/meetings";
import type { Session } from "../shared/accounts";
import { access, ask, idOf, person, serveKeys, type Someone } from "./people";

/** A stand-in for the provider. Each test says what it answers. */
type Form = Record<string, string>;
const asked: { url: string; form: Form }[] = [];
let grant: (form: Form) => Response,
  listed: (calendar: string) => Response,
  lists: () => Response,
  outlook: {
    grant: () => Response;
    listed: (calendar: string | null) => Response;
    lists: () => Response;
    prefer?: string | null;
  };
const EVENTS =
    "https://www.googleapis.com/auth/userinfo.email openid https://www.googleapis.com/auth/calendar.events.readonly",
  SCOPE = `${EVENTS} https://www.googleapis.com/auth/calendar.calendarlist.readonly`;
const idToken = (claims: object) => `h.${btoa(JSON.stringify(claims)).replaceAll("=", "")}.s`;
const granted = (more: object = {}) =>
  Response.json({
    access_token: "access-1",
    refresh_token: "refresh-1",
    scope: SCOPE,
    id_token: idToken({ email: "ann@work.test" }),
    ...more,
  });
beforeAll(() => {
  serveKeys();
  const others = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const form = Object.fromEntries(
      new URLSearchParams(init?.body instanceof URLSearchParams ? init.body : ""),
    );
    if (url === "https://oauth2.googleapis.com/token") {
      asked.push({ url, form });
      return grant(form);
    }
    if (url === "https://oauth2.googleapis.com/revoke") {
      asked.push({ url, form });
      return new Response();
    }
    if (url.startsWith("https://www.googleapis.com/calendar/v3/users/me/calendarList?")) return lists();
    const google = /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/([^/]+)\/events\?/.exec(url),
      graph = /^https:\/\/graph\.microsoft\.com\/v1\.0\/me\/(?:calendars\/([^/]+)\/)?calendarView\?/.exec(
        url,
      );
    if (google) {
      asked.push({ url, form: { authorization: new Headers(init?.headers).get("authorization")! } });
      return listed(decodeURIComponent(google[1]!));
    }
    if (/^https:\/\/login\.microsoftonline\.com\/[^/]+\/oauth2\/v2\.0\/token$/.test(url)) {
      asked.push({ url, form });
      return outlook.grant();
    }
    if (url.startsWith("https://graph.microsoft.com/v1.0/me/calendars?")) return outlook.lists();
    if (graph) {
      outlook.prefer = new Headers(init?.headers).get("prefer");
      return outlook.listed(graph[1] ? decodeURIComponent(graph[1]) : null);
    }
    return others(url, init);
  });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  asked.length = 0;
  grant = () => granted();
  listed = () => Response.json({ items: [] });
  lists = () =>
    Response.json({
      items: [
        { id: "team@group", summary: "Team" },
        { id: "boss@work.test", summary: "boss@work.test", summaryOverride: "Boss" },
        { id: "ann@work.test", summary: "Ann", primary: true },
      ],
    });
  outlook = {
    grant: () =>
      granted({
        scope: "openid https://graph.microsoft.com/calendars.readbasic",
        id_token: idToken({ preferred_username: "ann@outlook.test" }),
      }),
    listed: () => Response.json({ value: [] }),
    lists: () =>
      Response.json({
        value: [
          { id: "b/2=", name: "Birthdays" },
          { id: "a1", name: "Calendar", isDefaultCalendar: true },
        ],
      }),
  };
});

const server = {
  ...access,
  GOOGLE_CLIENT_ID: "gid",
  GOOGLE_CLIENT_SECRET: "gsecret",
  MICROSOFT_CLIENT_ID: "mid",
  MICROSOFT_CLIENT_SECRET: "msecret",
};
const someone = (name: string, e: Env = server) => person(`${name}@example.com`, e);
/** Starts connecting, as the button does. */
async function begin(who: Someone, provider = "google") {
  const res = await who(`/calendar/${provider}/connect`, "POST");
  expect(res.status).toBe(200);
  const url = new URL(((await res.json()) as { url: string }).url),
    cookie = res.headers.get("set-cookie")!;
  return { url, state: url.searchParams.get("state")!, cookie, headers: { cookie: cookie.split(";")[0]! } };
}
/** Comes back from the provider and tells where it was sent. */
async function back(who: Someone, query: string, headers?: Record<string, string>, provider = "google") {
  const res = await who(`/calendar/${provider}/callback?${query}`, "GET", undefined, headers);
  expect(res.status).toBe(302);
  return res.headers.get("location");
}
async function connect(who: Someone, provider = "google") {
  const { state, headers } = await begin(who, provider);
  expect(await back(who, `code=abc&state=${state}`, headers, provider)).toBe(
    `/events?calendar=connected&with=${provider}`,
  );
}
const HOUR = 3_600_000,
  T0 = Date.UTC(2030, 0, 7);
const view = async (who: Someone) =>
  (await (await who(`/calendar?from=${T0}&to=${T0 + 14 * 24 * HOUR}`)).json()) as CalendarView;
const at = (hour: number) => ({ dateTime: new Date(T0 + hour * HOUR).toISOString() });
const meeting = (id: string, hour: number, more: object = {}) => ({
  id,
  summary: id,
  start: at(hour),
  end: at(hour + 1),
  ...more,
});

test("connecting goes to the provider with a state, a challenge for the code and the way back", async () => {
  const who = someone("start"),
    { url, cookie } = await begin(who),
    q = Object.fromEntries(url.searchParams);
  expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(q).toMatchObject({
    client_id: "gid",
    response_type: "code",
    redirect_uri: "https://mimi.test/api/calendar/google/callback",
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent",
    login_hint: "start@example.com",
  });
  expect(q.scope!.split(" ").slice(2)).toEqual([
    "https://www.googleapis.com/auth/calendar.events.readonly",
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  ]);
  expect(q.state!.length).toBeGreaterThanOrEqual(32);
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Lax/);
  expect(cookie).toMatch(/Secure/);
  expect(cookie).toMatch(/Path=\/api\/calendar/);
  const second = await begin(who);
  expect(second.state).not.toBe(q.state);
  const res = await who(
    `/calendar/google/callback?code=abc&state=${second.state}`,
    "GET",
    undefined,
    second.headers,
  );
  expect(res.headers.get("set-cookie")).toMatch(/openmimi-calendar=;.*Max-Age=0/);
  const { form } = asked[0]!;
  expect(form).toMatchObject({
    grant_type: "authorization_code",
    code: "abc",
    client_secret: "gsecret",
    redirect_uri: "https://mimi.test/api/calendar/google/callback",
  });
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(form.code_verifier)),
  );
  expect(second.url.searchParams.get("code_challenge")).toBe(
    btoa(String.fromCharCode(...digest))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", ""),
  );
});
test("a wrong or missing state stores nothing", async () => {
  const who = someone("forged"),
    { state, headers } = await begin(who);
  for (const [query, sent] of [
    ["code=abc&state=guess", headers],
    ["code=abc", headers],
    [`code=abc&state=${state}`, undefined],
    [`error=server_error&state=${state}`, headers],
  ] as const)
    expect(await back(who, query, sent)).toBe("/events?calendar=failed&with=google");
  expect(asked).toEqual([]);
  expect((await view(who)).accounts).toEqual([]);
});
test("saying no, unticking the calendar or getting no refresh token each say so and store nothing", async () => {
  const who = someone("half");
  const outcome = async (query: (state: string) => string) => {
    const { state, headers } = await begin(who);
    return back(who, query(state), headers);
  };
  expect(await outcome((s) => `error=access_denied&state=${s}`)).toBe("/events?calendar=denied&with=google");
  grant = () => granted({ scope: "openid https://www.googleapis.com/auth/userinfo.email" });
  expect(await outcome((s) => `code=abc&state=${s}`)).toBe("/events?calendar=incomplete&with=google");
  grant = () => granted({ refresh_token: undefined });
  expect(await outcome((s) => `code=abc&state=${s}`)).toBe("/events?calendar=incomplete&with=google");
  grant = () => Response.json({ error: "invalid_client" }, { status: 401 });
  expect(await outcome((s) => `code=abc&state=${s}`)).toBe("/events?calendar=failed&with=google");
  expect((await view(who)).accounts).toEqual([]);
});
test("the stored token cannot be read from the database, and opens only with the same client secret", async () => {
  const who = someone("sealed");
  await connect(who);
  const stored = await env.DB.prepare("SELECT token FROM calendars WHERE user_id = ?")
    .bind(await idOf(who))
    .first<string>("token");
  expect(stored).not.toContain("refresh-1");
  expect(atob(stored!)).not.toContain("refresh-1");
  const replaced = someone("sealed", { ...server, GOOGLE_CLIENT_SECRET: "another" });
  expect((await view(replaced)).accounts).toEqual([
    { provider: "google", email: "ann@work.test", state: "expired" },
  ]);
});
test("events come back in order, without all-day, cancelled and declined ones, each with a safe way to join", async () => {
  const who = someone("list");
  await connect(who);
  listed = () =>
    Response.json({
      items: [
        meeting("described", 5, {
          description: '<a href="https://us02web.zoom.us/j/1?pwd=a&amp;from=b">join</a>',
        }),
        meeting("conference", 1, {
          htmlLink: "https://www.google.com/calendar/event?eid=1",
          conferenceData: {
            entryPoints: [
              { entryPointType: "phone", uri: "tel:+1" },
              { entryPointType: "video", uri: "https://meet.google.com/abc-defg-hij" },
            ],
          },
        }),
        { id: "allday", summary: "Holiday", start: { date: "2030-01-07" }, end: { date: "2030-01-08" } },
        meeting("cancelled", 2, { status: "cancelled" }),
        meeting("declined", 3, { attendees: [{ self: true, responseStatus: "declined" }] }),
        meeting("plain", 4, {
          attendees: [{ responseStatus: "declined" }, { self: true, responseStatus: "accepted" }],
          location: "http://zoom.us/j/2 or https://notzoom.us/j/3",
          hangoutLink: "javascript:alert(1)",
          htmlLink: "javascript:alert(2)",
        }),
      ],
    });
  const { events, accounts } = await view(who);
  expect(accounts).toEqual([{ provider: "google", email: "ann@work.test", state: "ok" }]);
  expect(events.map((e) => [e.id, e.join, e.service])).toEqual([
    ["google:conference", "https://meet.google.com/abc-defg-hij", "Google Meet"],
    ["google:plain", null, null],
    ["google:described", "https://us02web.zoom.us/j/1?pwd=a&from=b", "Zoom"],
  ]);
  expect(events[0]).toMatchObject({
    title: "conference",
    start: T0 + HOUR,
    end: T0 + 2 * HOUR,
    page: "https://www.google.com/calendar/event?eid=1",
    record: null,
  });
  expect(events[1]!.page).toBeNull();
  const query = new URL(asked.at(-1)!.url).searchParams;
  expect([query.get("timeMin"), query.get("singleEvents"), asked.at(-1)!.form.authorization]).toEqual([
    new Date(T0).toISOString(),
    "true",
    "Bearer access-1",
  ]);
});
test("only real call services count as calls", () => {
  for (const link of [
    "https://notzoom.us/j/1",
    "https://zoom.us.evil.test/j/1",
    "https://evil.test/zoom.us",
    "https://zoom.us@evil.test/j",
    "http://zoom.us/j/1",
  ])
    expect([link, findCall([link]), serviceOf(link)]).toEqual([link, null, null]);
  expect(
    findCall([null, "Docs: https://example.com. Call: <https://teams.microsoft.com/l/meetup-join/x>"]),
  ).toBe("https://teams.microsoft.com/l/meetup-join/x");
  expect(findCall(["&lt;https://acme.webex.com/meet/ann&gt; (https://zoom.us/j/9)."])).toBe(
    "https://acme.webex.com/meet/ann",
  );
  expect(findCall(["Join (https://zoom.us/j/9)."])).toBe("https://zoom.us/j/9");
});
test("a grant that was withdrawn reads as expired, and other trouble as unreachable", async () => {
  const who = someone("gone");
  await connect(who);
  const state = async () => (await view(who)).accounts[0]!.state;
  grant = () => Response.json({ error: "invalid_grant" }, { status: 400 });
  expect(await state()).toBe("expired");
  grant = () => Response.json({ error: "interaction_required" }, { status: 400 });
  expect(await state()).toBe("expired");
  grant = () => new Response("busy", { status: 503 });
  expect(await state()).toBe("unreachable");
  grant = () => granted();
  listed = () => new Response("no", { status: 401 });
  expect(await state()).toBe("expired");
  listed = () => new Response("no", { status: 500 });
  expect(await state()).toBe("unreachable");
});
test("a new refresh token from the provider is the one used next time", async () => {
  const who = someone("rotate");
  await connect(who);
  grant = () => granted({ refresh_token: "refresh-2" });
  await view(who);
  grant = () => granted({ refresh_token: undefined });
  asked.length = 0;
  await view(who);
  await view(who);
  expect(asked.filter((a) => a.form.grant_type).map((a) => a.form.refresh_token)).toEqual([
    "refresh-2",
    "refresh-2",
  ]);
});
test("nobody sees another person's calendar", async () => {
  await connect(someone("mine"));
  listed = () => Response.json({ items: [meeting("secret", 1)] });
  asked.length = 0;
  const other = someone("other");
  expect(await view(other)).toEqual({ accounts: [], events: [] });
  expect((await other("/calendar/google", "DELETE")).status).toBe(204);
  expect(asked).toEqual([]);
  expect((await view(someone("mine"))).events).toHaveLength(1);
});
test("a shared password connects no calendar", async () => {
  const shared = {
    ...server,
    ACCESS_TEAM_DOMAIN: undefined,
    ACCESS_AUD: undefined,
    APP_PASSWORD: "correct horse",
  } as unknown as Env;
  const login = await (
    await import("../worker/index")
  ).default.request(
    "https://mimi.test/api/login",
    {
      method: "POST",
      headers: { "x-requested-with": "test" },
      body: JSON.stringify({ password: "correct horse" }),
    },
    shared,
  );
  const cookie = { cookie: login.headers.get("set-cookie")!.split(";")[0]! };
  for (const [path, method] of [
    ["/calendar/google/connect", "POST"],
    ["/calendar/google/callback?code=a&state=b", "GET"],
    ["/calendar/google", "DELETE"],
    ["/calendar/google/calendars", "GET"],
    ["/calendar/google/calendars", "PUT"],
    [`/calendar?from=${T0}&to=${T0 + HOUR}`, "GET"],
  ] as const)
    expect([path, (await ask(shared, path, cookie, method)).status]).toEqual([path, 403]);
  expect(((await (await ask(shared, "/session", cookie)).json()) as Session).calendars).toEqual([]);
});
test("only calendars the server has an app for are offered", async () => {
  const offered = async (who: Someone) => ((await (await who("/session")).json()) as Session).calendars;
  expect(await offered(someone("offer"))).toEqual(["google", "microsoft"]);
  const without = someone("offer", { ...server, GOOGLE_CLIENT_SECRET: undefined } as unknown as Env);
  expect(await offered(without)).toEqual(["microsoft"]);
  expect((await without("/calendar/google/connect", "POST")).status).toBe(503);
  expect((await someone("offer")("/calendar/yahoo/connect", "POST")).status).toBe(404);
  await connect(someone("offer"));
  expect((await view(without)).accounts).toEqual([]);
});
test("a period has to make sense", async () => {
  const who = someone("period");
  for (const q of [
    "",
    "from=1",
    `from=${T0}&to=${T0}`,
    `from=${T0}&to=${T0 + 32 * 24 * HOUR}`,
    "from=a&to=b",
  ])
    expect([q, (await who(`/calendar?${q}`)).status]).toEqual([q, 400]);
});
test("disconnecting forgets the calendar and takes back the grant", async () => {
  const who = someone("leave");
  await connect(who);
  asked.length = 0;
  expect((await who("/calendar/google", "DELETE")).status).toBe(204);
  await vi.waitFor(() =>
    expect(asked).toEqual([{ url: "https://oauth2.googleapis.com/revoke", form: { token: "refresh-1" } }]),
  );
  expect(
    await env.DB.prepare("SELECT count(*) AS n FROM calendars WHERE user_id = ?")
      .bind(await idOf(who))
      .first("n"),
  ).toBe(0);
  expect((await view(who)).accounts).toEqual([]);
});

const choices = async (who: Someone, provider = "google") =>
  (await (await who(`/calendar/${provider}/calendars`)).json()) as CalendarChoice[] | null;
const choose = async (who: Someone, ids: unknown, provider = "google") =>
  (await who(`/calendar/${provider}/calendars`, "PUT", { ids })).status;
const ticked = async (who: Someone, provider = "google") =>
  (await choices(who, provider))!.filter((c) => c.on).map((c) => c.id);
const titles = async (who: Someone) => (await view(who)).events.map((e) => e.title);
test("the main calendar is shown until others are chosen, and then only the chosen ones", async () => {
  const who = someone("choose");
  await connect(who);
  listed = (calendar) => Response.json({ items: [meeting(`of ${calendar}`, 1)] });
  expect(await choices(who)).toEqual([
    { id: "ann@work.test", name: "Ann", main: true, on: true },
    { id: "boss@work.test", name: "Boss", main: false, on: false },
    { id: "team@group", name: "Team", main: false, on: false },
  ]);
  expect(await titles(who)).toEqual(["of primary"]);
  expect(await choose(who, ["team@group", "boss@work.test"])).toBe(204);
  expect((await titles(who)).sort()).toEqual(["of boss@work.test", "of team@group"]);
  expect(await ticked(who)).toEqual(["boss@work.test", "team@group"]);
});
test("only calendars of the account can be chosen, at least one and not too many", async () => {
  const who = someone("picky");
  await connect(who);
  for (const ids of [undefined, "team@group", [], ["../../users/me/settings"], [5]])
    expect([ids, await choose(who, ids)]).toEqual([ids, 400]);
  expect(await choose(who, ["team@group", "../../users/me/settings"])).toBe(204);
  expect(await ticked(who)).toEqual(["team@group"]);
  const many = Array.from({ length: 21 }, (_, i) => ({ id: `c${i}`, summary: `c${i}` }));
  lists = () => Response.json({ items: many });
  expect(
    await choose(
      who,
      many.map((c) => c.id),
    ),
  ).toBe(400);
  expect(
    await choose(
      who,
      many.slice(1).map((c) => c.id),
    ),
  ).toBe(204);
});
test("a meeting in two chosen calendars is shown once, and a calendar that is gone hides nothing else", async () => {
  const who = someone("twice");
  await connect(who);
  await choose(who, ["ann@work.test", "boss@work.test", "team@group"]);
  listed = (calendar) =>
    calendar === "team@group"
      ? new Response("gone", { status: 404 })
      : Response.json({
          items: [meeting("shared", 1, { summary: `from ${calendar}` }), meeting(calendar, 2)],
        });
  const { accounts, events } = await view(who);
  expect(accounts[0]!.state).toBe("ok");
  expect(events.map((e) => e.title).sort()).toEqual([
    "ann@work.test",
    "boss@work.test",
    "from ann@work.test",
  ]);
  listed = (calendar) =>
    calendar === "team@group" ? new Response("no", { status: 500 }) : Response.json({ items: [] });
  expect((await view(who)).accounts[0]!.state).toBe("unreachable");
});
test("access from before the list was asked for still shows events, and the list asks to connect again", async () => {
  const who = someone("before");
  await connect(who);
  listed = (calendar) => Response.json({ items: [meeting(calendar, 1)] });
  grant = () => granted({ scope: "openid https://www.googleapis.com/auth/calendar.events.owned.readonly" });
  expect(await titles(who)).toEqual(["primary"]);
  expect(await choices(who)).toBeNull();
  expect(await choose(who, ["team@group"])).toBe(400);
  grant = () => Response.json({ error: "invalid_grant" }, { status: 400 });
  expect(await choices(who)).toBeNull();
  grant = () => granted();
  lists = () => new Response("busy", { status: 503 });
  expect((await who("/calendar/google/calendars")).status).toBe(502);
  // Unticking only the list still connects.
  grant = () => granted({ scope: EVENTS });
  await connect(who);
  expect(await titles(who)).toEqual(["primary"]);
});
test("connecting again keeps the choice, unless it is another account", async () => {
  const who = someone("again");
  await connect(who);
  await choose(who, ["team@group"]);
  await connect(who);
  expect(await ticked(who)).toEqual(["team@group"]);
  grant = () => granted({ id_token: idToken({ email: "ann@home.test" }) });
  await connect(who);
  expect(await ticked(who)).toEqual(["ann@work.test"]);
});
test("nobody sees or changes another person's choice", async () => {
  const who = someone("chooser"),
    other = someone("nosy");
  await connect(who);
  expect((await other("/calendar/google/calendars")).status).toBe(404);
  expect(await choose(other, ["team@group"])).toBe(404);
  await connect(other);
  await choose(other, ["team@group"]);
  expect(await ticked(who)).toEqual(["ann@work.test"]);
});

const graphTime = (hour: number) => ({
  dateTime: `${new Date(T0 + hour * HOUR).toISOString().slice(0, -1)}0000`,
  timeZone: "UTC",
});
const appointment = (id: string, hour: number, more: object = {}) => ({
  id,
  subject: id,
  start: graphTime(hour),
  end: graphTime(hour + 1),
  ...more,
});
test("Outlook signs in at the server's tenant and keeps the grant without a revoke address", async () => {
  const who = someone("tenant", { ...server, MICROSOFT_TENANT: "contoso-id" } as Env),
    { url } = await begin(who, "microsoft"),
    q = Object.fromEntries(url.searchParams);
  expect(url.origin + url.pathname).toBe(
    "https://login.microsoftonline.com/contoso-id/oauth2/v2.0/authorize",
  );
  expect(q).toMatchObject({
    client_id: "mid",
    redirect_uri: "https://mimi.test/api/calendar/microsoft/callback",
    prompt: "select_account",
    code_challenge_method: "S256",
  });
  expect(q.scope!.split(" ")).toEqual([
    "openid",
    "email",
    "profile",
    "offline_access",
    "Calendars.ReadBasic",
  ]);
  expect((await begin(someone("tenant"), "microsoft")).url.pathname).toBe("/common/oauth2/v2.0/authorize");
  await connect(who, "microsoft");
  expect(asked.at(-1)!.url).toBe("https://login.microsoftonline.com/contoso-id/oauth2/v2.0/token");
  expect((await view(who)).accounts).toEqual([
    { provider: "microsoft", email: "ann@outlook.test", state: "ok" },
  ]);
  expect((await who("/calendar/microsoft", "DELETE")).status).toBe(204);
  expect((await view(who)).accounts).toEqual([]);
});
test("Outlook events read the same as Google's", async () => {
  const who = someone("outlook");
  await connect(who, "microsoft");
  await connect(who);
  listed = () => Response.json({ items: [meeting("google-one", 2)] });
  outlook.listed = () =>
    Response.json({
      value: [
        appointment("teams", 1, {
          onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/1" },
          webLink: "https://outlook.office365.com/owa/?itemid=1",
        }),
        appointment("room", 3, {
          onlineMeeting: null,
          location: { displayName: "Room 1, https://zoom.us/j/5" },
        }),
        appointment("allday", 4, { isAllDay: true }),
        appointment("cancelled", 4, { isCancelled: true }),
        appointment("declined", 4, { responseStatus: { response: "declined" } }),
      ],
    });
  const { events } = await view(who);
  expect(events.map((e) => [e.id, e.start, e.service])).toEqual([
    ["microsoft:teams", T0 + HOUR, "Microsoft Teams"],
    ["google:google-one", T0 + 2 * HOUR, null],
    ["microsoft:room", T0 + 3 * HOUR, "Zoom"],
  ]);
  expect(events[0]).toMatchObject({
    title: "teams",
    end: T0 + 2 * HOUR,
    page: "https://outlook.office365.com/owa/?itemid=1",
  });
  expect(outlook.prefer).toBe('outlook.timezone="UTC"');
});
test("Outlook calendars can be chosen too", async () => {
  const who = someone("outlook-choice");
  await connect(who, "microsoft");
  outlook.listed = (calendar) => Response.json({ value: [appointment(`of ${calendar}`, 1)] });
  expect(await choices(who, "microsoft")).toEqual([
    { id: "a1", name: "Calendar", main: true, on: true },
    { id: "b/2=", name: "Birthdays", main: false, on: false },
  ]);
  expect(await titles(who)).toEqual(["of null"]);
  expect(await choose(who, ["a1", "b/2="], "microsoft")).toBe(204);
  expect((await titles(who)).sort()).toEqual(["of a1", "of b/2="]);
});
test("one calendar failing does not hide the other", async () => {
  const who = someone("both");
  await connect(who);
  await connect(who, "microsoft");
  outlook.listed = () => Response.json({ value: [appointment("still-here", 1)] });
  grant = () => Response.json({ error: "invalid_grant" }, { status: 400 });
  const { accounts, events } = await view(who);
  expect(accounts.map((a) => [a.provider, a.state])).toEqual([
    ["google", "expired"],
    ["microsoft", "ok"],
  ]);
  expect(events.map((e) => e.id)).toEqual(["microsoft:still-here"]);
});

const create = async (who: Someone, event: unknown) => {
  const res = await who("/meetings", "POST", {
    filename: "Recording.webm",
    contentType: "audio/webm",
    size: 1,
    language: "en",
    event,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
};
const finish = (id: string, when: number) =>
  env.DB.prepare("UPDATE meetings SET status = 'ready', created_at = ? WHERE id = ?").bind(when, id).run();
const name = async (who: Someone, id: string) =>
  ((await (await who(`/meetings/${id}`)).json()) as Meeting).name;
test("a recording made from an event has its title and can be opened from it, by its owner only", async () => {
  const who = someone("record"),
    colleague = someone("colleague");
  await connect(who);
  await connect(colleague);
  listed = () => Response.json({ items: [meeting("planning", 1)] });
  const record = async (p: Someone) => (await view(p)).events[0]!.record;
  const first = await create(who, { id: "google:planning", title: "Planning" }),
    second = await create(who, { id: "google:planning", title: `  ${"x".repeat(199)}😀 ` });
  expect(await record(who)).toBeNull();
  await finish(first, 1);
  expect(await record(who)).toBe(first);
  await finish(second, 2);
  expect(await record(who)).toBe(second);
  expect(await record(colleague)).toBeNull();
  expect([await name(who, first), await name(who, second)]).toEqual(["Planning", "x".repeat(199)]);
  await who(`/meetings/${second}`, "DELETE");
  expect(await record(who)).toBe(first);
  await who(`/meetings/${first}`, "DELETE");
  expect(await record(who)).toBeNull();
});
test("an event that is not valid does not stop the recording", async () => {
  const who = someone("broken");
  for (const event of [
    null,
    "planning",
    { id: "google:", title: "T" },
    { id: "yahoo:1", title: "T" },
    { id: "google:1", title: " " },
    { id: "google:1", title: 5 },
    { id: `google:${"x".repeat(1101)}`, title: "T" },
  ]) {
    const id = await create(who, event);
    expect([
      await name(who, id),
      await env.DB.prepare("SELECT event_id FROM meetings WHERE id = ?").bind(id).first("event_id"),
    ]).toEqual(["Recording.webm", null]);
  }
});
