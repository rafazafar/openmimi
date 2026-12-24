import { expect, test } from "vitest";
import { speechCapabilities } from "../shared/speech";
import { cloudflare as nova } from "../worker/providers/speech/cloudflare";
import { elevenlabs } from "../worker/providers/speech/elevenlabs";
import { cloudflare } from "../worker/providers/language/cloudflare";
import { openai } from "../worker/providers/language/openai";

for (const provider of [nova, elevenlabs]) {
  test(`${provider.id} implements the live capability it advertises`, () => {
    expect(Boolean(provider.liveAddress)).toBe(speechCapabilities[provider.id].live);
  });
}

test("both language adapters normalize text and token counts", () => {
  const delta = { text: "Hello" };
  const usage = { input_tokens: 4, output_tokens: 1 };
  expect(openai.decode(JSON.stringify({ type: "response.output_text.delta", delta: "Hello" }))).toMatchObject(
    delta,
  );
  expect(cloudflare.decode(JSON.stringify({ choices: [{ delta: { content: "Hello" } }] }))).toMatchObject(
    delta,
  );
  expect(openai.decode(JSON.stringify({ type: "response.completed", response: { usage } })).usage).toEqual(
    usage,
  );
  expect(
    cloudflare.decode(JSON.stringify({ usage: { prompt_tokens: 4, completion_tokens: 1 } })).usage,
  ).toEqual(usage);
});
