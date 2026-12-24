import { afterEach, expect, test, vi } from "vitest";
import app from "../worker/index";
import { modelName } from "../worker/ai";
import { access, ask, forged, now, serveKeys, token } from "./people";

afterEach(() => vi.unstubAllGlobals());

test("a visitor with a valid Access token gets in", async () => {
  serveKeys();
  const h = { "cf-access-jwt-assertion": await token() };
  expect((await ask(access, "/meetings", h)).status).toBe(200);
  expect(await (await ask(access, "/session", h)).json()).toMatchObject({
    signedIn: true,
    access: true,
    missing: [],
    model: "house-model",
  });
  expect(await (await ask(access, "/session")).json()).toMatchObject({ signedIn: false, model: null });
});
test("the model is shown without the route in front of it", () => {
  expect(
    ["cx/bla-bla", "bla-bla"].map((SUMMARY_MODEL) => modelName({ ...access, SUMMARY_MODEL } as Env)),
  ).toEqual(["bla-bla", "bla-bla"]);
  // Without a key it is the model on Workers AI, whatever was meant for OpenAI.
  expect(
    ["cx/bla-bla", "@cf/zai-org/glm-5.3"].map((SUMMARY_MODEL) =>
      modelName({ ...access, OPENAI_API_KEY: "", SUMMARY_MODEL } as Env),
    ),
  ).toEqual(["gpt-oss-120b", "glm-5.3"]);
});
test("tokens that are forged, expired, or for another app or team are refused", async () => {
  serveKeys();
  for (const t of [
    await token({}, forged),
    await token({ exp: now - 5 }),
    await token({ aud: ["app-2"] }),
    await token({ iss: "https://other.cloudflareaccess.com" }),
    "junk",
    "",
  ])
    expect((await ask(access, "/meetings", { "cf-access-jwt-assertion": t })).status).toBe(401);
});
test("with Access on, the password does nothing, and half a setup stays locked", async () => {
  expect((await ask(access, "/login", {}, "POST")).status).toBe(400);
  serveKeys();
  const half = { ...access, ACCESS_AUD: "" },
    h = { "cf-access-jwt-assertion": await token() };
  expect((await ask(half, "/meetings", h)).status).toBe(401);
  expect(await (await ask(half, "/session", h)).json()).toMatchObject({ missing: ["ACCESS_AUD"] });
});
test("another website cannot make changes through a signed-in browser", async () => {
  serveKeys();
  const res = await app.request(
    "https://mimi.test/api/meetings/x",
    { method: "DELETE", headers: { "cf-access-jwt-assertion": await token() } },
    access,
  );
  expect(res.status).toBe(400);
});
