import type { Context } from "hono";
import { getSignedCookie, setSignedCookie } from "hono/cookie";
import { verifyWithJwks } from "hono/jwt";
import type { Person, Role, UserSettings } from "../shared/accounts";
import type { App } from "./http";

export const COOKIE = "openmimi";
const MONTH = 60 * 60 * 24 * 30;
/** The one account everybody uses with a shared password. */
export const EVERYONE = "everyone";

/** With Cloudflare Access set up, it decides who gets in and the shared password is switched off. */
export const usesAccess = (env: Env) => Boolean(env.ACCESS_TEAM_DOMAIN || env.ACCESS_AUD);

export function missingSettings(env: Env): string[] {
  const needed = usesAccess(env)
    ? (["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"] as const)
    : (["APP_PASSWORD"] as const);
  // Workers AI transcribes when there is no key.
  return [...needed, ...(env.AI ? [] : (["ELEVENLABS_API_KEY"] as const))].filter((k) => !env[k]);
}

/** Who is asking: an address from Access, null for someone with the shared password, undefined for a stranger. */
async function identify(c: Context<App>): Promise<string | null | undefined> {
  if (!usesAccess(c.env))
    return Boolean(c.env.APP_PASSWORD) &&
      Number(await getSignedCookie(c, c.env.APP_PASSWORD, COOKIE)) > Date.now()
      ? null
      : undefined;
  // Access already checked this visitor. Checking its signature here keeps the app locked if the Access rule is ever removed.
  const token = c.req.header("cf-access-jwt-assertion"),
    { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud } = c.env;
  if (!token || !team || !aud) return undefined;
  try {
    const claims = await verifyWithJwks(
      token,
      {
        jwks_uri: `https://${team}/cdn-cgi/access/certs`,
        allowedAlgorithms: ["RS256"],
        verification: { iss: `https://${team}`, aud },
      },
      { cf: { cacheTtl: 600, cacheEverything: true } } as RequestInit,
    );
    // Service tokens have a name instead of an address.
    const who = claims.email || claims.common_name;
    return typeof who === "string" && who ? who.toLowerCase() : undefined;
  } catch (e) {
    console.warn("Rejected an Access token:", e instanceof Error ? e.name : e);
    return undefined;
  }
}

export type User = Person & {
  settings: UserSettings;
  /** False for the account behind a shared password. */ personal: boolean;
  admin: boolean;
};
type Row = Person & { settings: string; role: Role };
const COLS = "id, name, email, picture, settings, role";
/** The address in ADMIN_EMAIL is always an admin, so the workspace cannot end up without one. */
export const isFirstAdmin = (env: Env, email: string | null) =>
  Boolean(env.ADMIN_EMAIL) && email?.toLowerCase() === env.ADMIN_EMAIL.trim().toLowerCase();
const firstName = (email: string) =>
  email
    .split("@")[0]!
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ") || email;

/** The signed-in person, with an account made on their first visit. */
export async function whoIs(c: Context<App>): Promise<User | null> {
  const email = await identify(c),
    { DB } = c.env;
  if (email === undefined) return null;
  const find = () =>
    (email === null
      ? DB.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).bind(EVERYONE)
      : DB.prepare(`SELECT ${COLS} FROM users WHERE email = ?`).bind(email)
    ).first<Row>();
  let row = await find();
  if (!row) {
    await DB.prepare(
      "INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
    )
      .bind(
        email === null ? EVERYONE : crypto.randomUUID(),
        email,
        email === null ? "Everyone" : firstName(email),
        Date.now(),
      )
      .run();
    row = await find();
  }
  if (!row) return null;
  const { role, settings, ...person } = row;
  // Without personal accounts or a first admin there is nobody to hand out roles, so everyone may change the workspace.
  return {
    ...person,
    settings: JSON.parse(settings) as UserSettings,
    personal: email !== null,
    admin: email === null || !c.env.ADMIN_EMAIL || role === "admin" || isFirstAdmin(c.env, email),
  };
}
/** What to store as the owner of something this person makes. Nobody owns what is made with a shared password. */
export const ownerOf = (u: User) => (u.personal ? u.id : null);

export async function passwordMatches(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all(
    [a, b].map((s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))),
  );
  return (
    crypto.subtle as unknown as { timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean }
  ).timingSafeEqual(x!, y!);
}
export const startSession = (c: Context<App>) =>
  setSignedCookie(c, COOKIE, String(Date.now() + MONTH * 1000), c.env.APP_PASSWORD, {
    httpOnly: true,
    sameSite: "Strict",
    secure: new URL(c.req.url).protocol === "https:",
    path: "/",
    maxAge: MONTH,
  });
