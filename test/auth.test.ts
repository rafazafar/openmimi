import { env } from "cloudflare:workers";
import { sign } from "hono/jwt";
import { afterEach, expect, test, vi } from "vitest";
import app from "../worker/index";

const TEAM = "team.cloudflareaccess.com", AUD = "app-1";
const access = { ...env, APP_PASSWORD: "still set", ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
const ask = (e: Env, path: string, headers: Record<string, string> = {}, method = "GET") => app.request(`https://mimi.test/api${path}`, { method, headers: { "x-requested-with": "test", ...headers } }, e);

const pair = async (kid: string) => {
  const k = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const priv = (await crypto.subtle.exportKey("jwk", k.privateKey)) as JsonWebKey, pub = (await crypto.subtle.exportKey("jwk", k.publicKey)) as JsonWebKey;
  return { priv: { ...priv, alg: "RS256", kid }, pub: { ...pub, alg: "RS256", kid } };
};
const real = await pair("k1"), forged = await pair("k1");
const now = Math.floor(Date.now() / 1000), claims = { iss: `https://${TEAM}`, aud: [AUD], email: "a@example.com", iat: now, exp: now + 600 };
const token = (changes: object = {}, key = real) => sign({ ...claims, ...changes }, key.priv as never, "RS256");
const serveKeys = () => vi.stubGlobal("fetch", async (url: string) => (url === `https://${TEAM}/cdn-cgi/access/certs` ? Response.json({ keys: [real.pub] }) : new Response(null, { status: 599 })));
afterEach(() => vi.unstubAllGlobals());

test("a visitor with a valid Access token gets in", async () => {
  serveKeys();
  const h = { "cf-access-jwt-assertion": await token() };
  expect((await ask(access, "/meetings", h)).status).toBe(200);
  expect(await (await ask(access, "/session", h)).json()).toMatchObject({ signedIn: true, access: true, missing: [] });
});
test("tokens that are forged, expired, or for another app or team are refused", async () => {
  serveKeys();
  for (const t of [await token({}, forged), await token({ exp: now - 5 }), await token({ aud: ["app-2"] }), await token({ iss: "https://other.cloudflareaccess.com" }), "junk", ""])
    expect((await ask(access, "/meetings", { "cf-access-jwt-assertion": t })).status).toBe(401);
});
test("with Access on, the password does nothing, and half a setup stays locked", async () => {
  expect((await ask(access, "/login", {}, "POST")).status).toBe(400);
  serveKeys();
  const half = { ...access, ACCESS_AUD: "" }, h = { "cf-access-jwt-assertion": await token() };
  expect((await ask(half, "/meetings", h)).status).toBe(401);
  expect(await (await ask(half, "/session", h)).json()).toMatchObject({ missing: ["ACCESS_AUD"] });
});
test("another website cannot make changes through a signed-in browser", async () => {
  serveKeys();
  const res = await app.request("https://mimi.test/api/meetings/x", { method: "DELETE", headers: { "cf-access-jwt-assertion": await token() } }, access);
  expect(res.status).toBe(400);
});
