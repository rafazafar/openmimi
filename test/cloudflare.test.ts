import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { toSegments } from "../shared/transcript";
import type { Session } from "../shared/accounts";
import { streamed, structured } from "../worker/ai";
import { missingSettings } from "../worker/auth";
import app from "../worker/index";
import { transcribe } from "../worker/providers";

type Call = { model: string; inputs: Record<string, unknown> };
/** A server without keys, whose Workers AI gives this reply. */
function keyless(reply: () => Response, extra: Partial<Env> = {}) {
  const calls: Call[] = [],
    AI = {
      run: async (model: string, inputs: Record<string, unknown>) => {
        calls.push({ model, inputs });
        return reply();
      },
    } as unknown as Ai;
  return {
    calls,
    server: { ...env, ELEVENLABS_API_KEY: undefined, OPENAI_API_KEY: undefined, AI, ...extra } as Env,
  };
}
const purpose = { kind: "ask" as const, user: null };
const events =
  (...list: unknown[]) =>
  () =>
    new Response(list.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n");
const said = (content: string, finish_reason: string | null = null) => ({
  choices: [{ delta: { content }, finish_reason }],
});
/** Workers AI repeats the usage, sends zeros once, and gives the final numbers last. */
const chat = (content: string, finish_reason = "stop") =>
  events(
    said(content.slice(0, 3)),
    said(content.slice(3), finish_reason),
    { choices: [], usage: { prompt_tokens: 0, completion_tokens: 0 } },
    { response: "", usage: { prompt_tokens: 11, completion_tokens: 4 } },
  );
const plan = (server: Env) =>
  structured<{ n: number }>(server, purpose, {
    name: "plan",
    schema: { type: "object" },
    instructions: "Be brief.",
    input: "Hello",
  });
const lastUsage = () =>
  env.DB.prepare(
    "SELECT input_tokens AS i, output_tokens AS o FROM ai_usage ORDER BY rowid DESC LIMIT 1",
  ).first();
const recording = {
  size: 5,
  address: null,
  open: async () => {
    await env.FILES.put("audio-test", "sound", { httpMetadata: { contentType: "audio/webm" } });
    return (await env.FILES.get("audio-test"))!;
  },
};

test("without an OpenAI key, Workers AI answers in the asked shape", async () => {
  const { calls, server } = keyless(chat('{"n":3}'), { SUMMARY_MODEL: "gpt-6.2-sol" });
  expect(await plan(server)).toEqual({ n: 3 });
  expect(calls[0]).toMatchObject({
    model: "@cf/openai/gpt-oss-120b",
    inputs: {
      messages: [
        { role: "system", content: expect.stringContaining('{"type":"object"}') },
        { role: "user", content: "Hello" },
      ],
      response_format: { json_schema: { schema: { type: "object" } } },
    },
  });
  expect(await lastUsage()).toEqual({ i: 11, o: 4 });
  const other = keyless(chat("{}"), { SUMMARY_MODEL: "@cf/zai-org/glm-5.3" });
  await plan(other.server);
  expect(other.calls[0]!.model).toBe("@cf/zai-org/glm-5.3");
});
test("a reply that was cut off is an error, not half an answer", async () => {
  await expect(plan(keyless(chat('{"n":', "length")).server)).rejects.toThrow("stopped early: length");
});
test("a reply that runs on without text is given up", async () => {
  await expect(plan(keyless(chat(`{"n":${" ".repeat(600)}`)).server)).rejects.toThrow("ran on without text");
});
test("a spent daily allowance is explained", async () => {
  const spent = () =>
    Response.json(
      {
        name: "AiError",
        internalCode: 4006,
        httpCode: 429,
        description: "you have used up your daily free allocation",
      },
      { status: 429 },
    );
  await expect(plan(keyless(spent).server)).rejects.toThrow(
    "free Cloudflare Workers AI allowance is used up",
  );
});

test("answers from Workers AI arrive as they are written", async () => {
  const heard: string[] = [],
    { server } = keyless(
      events(said("金曜"), said("日です。"), said("", "stop"), {
        choices: [],
        usage: { prompt_tokens: 9, completion_tokens: 2 },
      }),
    );
  expect(
    await streamed(
      server,
      purpose,
      { instructions: "", input: [{ role: "user", content: "いつ？" }] },
      async (t) => void heard.push(t),
    ),
  ).toBe("金曜日です。");
  expect(heard).toEqual(["金曜", "日です。"]);
  expect(await lastUsage()).toEqual({ i: 9, o: 2 });
  await expect(
    streamed(
      keyless(events(said("金曜"))).server,
      purpose,
      { instructions: "", input: [] },
      async () => undefined,
    ),
  ).rejects.toThrow("connection was closed");
});

test("without an ElevenLabs key, Nova-3 transcribes with speakers, and its late times are corrected", async () => {
  const word = (punctuated_word: string, start: number, speaker: number) => ({
    word: punctuated_word,
    punctuated_word,
    start,
    end: start + 0.5,
    speaker,
  });
  const { calls, server } = keyless(() =>
    Response.json({
      metadata: { duration: 9 },
      results: {
        channels: [
          {
            alternatives: [
              {
                words: [
                  word("次", 0.5, 0),
                  word("の", 1, 0),
                  word("release", 1.5, 0),
                  word("です。", 2, 1),
                  word("Sounds", 3.5, 1),
                  word("good.", 4, 1),
                ],
              },
            ],
          },
        ],
      },
    }),
  );
  const t = JSON.parse(await transcribe(server, recording, "a.webm", "ja+en"));
  expect(t.audio_duration_secs).toBe(9);
  expect(toSegments(t.words).map((s) => [s.speaker, s.start, s.text])).toEqual([
    ["speaker_0", 0, "次のreleaseです。"],
    ["speaker_1", 3, "Sounds good."],
  ]);
  expect(calls[0]).toMatchObject({
    model: "@cf/deepgram/nova-3",
    inputs: { audio: { contentType: "audio/webm" }, language: "multi", diarize: true },
  });
});

test("a large recording that ElevenLabs cannot fetch says what to open", async () => {
  await expect(
    transcribe(
      env,
      { ...recording, size: 424704473, address: "https://closed.test/p/recording/x" },
      "a.mp4",
      "ja",
    ),
  ).rejects.toThrow("need the path /p of this site to open without signing in");
});

test("a server without keys is complete, and says what it cannot do", async () => {
  const { server } = keyless(chat("{}")),
    ctx = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;
  expect(missingSettings(server)).toEqual([]);
  const call = (path: string, method = "GET", body?: unknown, cookie = "") =>
    app.fetch!(
      new Request(`https://mimi.test/api${path}`, {
        method,
        headers: { cookie, "x-requested-with": "test", "cf-connecting-ip": "7.7.7.7" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }) as never,
      server,
      ctx,
    ) as Promise<Response>;
  const cookie = (await call("/login", "POST", { password: "correct horse" })).headers
    .get("set-cookie")!
    .split(";")[0]!;
  expect((await (await call("/session", "GET", undefined, cookie)).json()) as Session).toMatchObject({
    missing: [],
    summaries: true,
    speech: "cloudflare",
  });
  const link = await call("/links", "POST", { url: "https://youtu.be/jNQXAC9IVRw", language: "en" }, cookie);
  expect(link.status).toBe(503);
  expect(((await link.json()) as { error: string }).error).toContain("ElevenLabs transcription");
  expect((await call("/live", "POST", { language: "en" }, cookie)).status).toBe(502);
});

test("a named speaker track does not request speaker detection", async () => {
  const { calls, server } = keyless(() => Response.json({ results: { channels: [] } }));
  await transcribe(server, recording, "voice.mp3", "ja+en", [], false);
  expect(calls[0]?.inputs.diarize).toBe(false);
});
