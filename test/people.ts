import { env } from "cloudflare:workers";
import { sign } from "hono/jwt";
import { vi } from "vitest";
import app from "../worker/index";

/** A stand-in for Cloudflare Access: signs people in the way it does, with a key of our own. */
export const TEAM = "team.cloudflareaccess.com", AUD = "app-1";
export const access = { ...env, APP_PASSWORD: "still set", ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
export const ask = (e: Env, path: string, headers: Record<string, string> = {}, method = "GET") => app.request(`https://mimi.test/api${path}`, { method, headers: { "x-requested-with": "test", ...headers } }, e);

const pair = async (kid: string) => {
  const k = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const priv = (await crypto.subtle.exportKey("jwk", k.privateKey)) as JsonWebKey, pub = (await crypto.subtle.exportKey("jwk", k.publicKey)) as JsonWebKey;
  return { priv: { ...priv, alg: "RS256", kid }, pub: { ...pub, alg: "RS256", kid } };
};
export const real = await pair("k1"), forged = await pair("k1");
export const now = Math.floor(Date.now() / 1000), claims = { iss: `https://${TEAM}`, aud: [AUD], email: "a@example.com", iat: now, exp: now + 600 };
export const token = (changes: object = {}, key = real) => sign({ ...claims, ...changes }, key.priv as never, "RS256");
export const serveKeys = () => vi.stubGlobal("fetch", async (url: string) => (url === `https://${TEAM}/cdn-cgi/access/certs` ? Response.json({ keys: [real.pub] }) : new Response(null, { status: 599 })));
