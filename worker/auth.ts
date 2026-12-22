import type { Context } from "hono";
import { getSignedCookie, setSignedCookie } from "hono/cookie";
import { verifyWithJwks } from "hono/jwt";

export type App = { Bindings: Env };
export const COOKIE = "openmimi";
const MONTH = 60 * 60 * 24 * 30;

/** With Cloudflare Access set up, it decides who gets in and the shared password is switched off. */
export const usesAccess = (env: Env) => Boolean(env.ACCESS_TEAM_DOMAIN || env.ACCESS_AUD);

export function missingSettings(env: Env): string[] {
  const needed = usesAccess(env) ? (["ACCESS_TEAM_DOMAIN", "ACCESS_AUD", "ELEVENLABS_API_KEY"] as const) : (["APP_PASSWORD", "ELEVENLABS_API_KEY"] as const);
  return needed.filter((k) => !env[k]);
}

export async function isSignedIn(c: Context<App>): Promise<boolean> {
  if (!usesAccess(c.env)) return Boolean(c.env.APP_PASSWORD) && Number(await getSignedCookie(c, c.env.APP_PASSWORD, COOKIE)) > Date.now();
  // Access already checked this visitor. Checking its signature here keeps the app locked if the Access rule is ever removed.
  const token = c.req.header("cf-access-jwt-assertion"), { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud } = c.env;
  if (!token || !team || !aud) return false;
  try {
    await verifyWithJwks(token, { jwks_uri: `https://${team}/cdn-cgi/access/certs`, allowedAlgorithms: ["RS256"], verification: { iss: `https://${team}`, aud } }, { cf: { cacheTtl: 600, cacheEverything: true } } as RequestInit);
    return true;
  } catch (e) {
    console.warn("Rejected an Access token:", e instanceof Error ? e.name : e);
    return false;
  }
}

export async function passwordMatches(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
  return (crypto.subtle as unknown as { timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean }).timingSafeEqual(x!, y!);
}
export const startSession = (c: Context<App>) => setSignedCookie(c, COOKIE, String(Date.now() + MONTH * 1000), c.env.APP_PASSWORD,
  { httpOnly: true, sameSite: "Strict", secure: new URL(c.req.url).protocol === "https:", path: "/", maxAge: MONTH });
