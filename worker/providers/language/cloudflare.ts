import type { Runtime } from "../../aiConfig";
import type { Message, Heard, Usage, Purpose, LanguageProvider, StructuredPrompt } from "./contract";
import { listen } from "./stream";
/** Runs on Cloudflare without a key. Gemma 4 26B has a larger context, but took over a minute to write minutes and was cut off. */
const CLOUDFLARE_MODEL = "@cf/openai/gpt-oss-120b";
/** Workers AI may stop after a few hundred tokens unless it is told otherwise. */
const LONGEST_REPLY = 16_000;
/** Without a key, only a Workers AI model will do. A name meant for OpenAI means nothing there. */
const cloudflareModel = (env: Env) =>
  (env.SUMMARY_MODEL?.startsWith("@cf/") ? env.SUMMARY_MODEL : CLOUDFLARE_MODEL) as typeof CLOUDFLARE_MODEL;
const requestCloudflare = (
  env: Runtime,
  ask: { instructions: string; input: string | Message[] },
  extra: Record<string, unknown> = {},
) => {
  const input: Message[] = typeof ask.input === "string" ? [{ role: "user", content: ask.input }] : ask.input;
  const effort = env.aiProtocol ? env.aiEffort : "medium";
  const reasoning: Record<string, unknown> = effort ? { reasoning_effort: effort } : {};
  return env.AI.run(
    cloudflareModel(env),
    {
      messages: [{ role: "system", content: ask.instructions }, ...input],
      max_completion_tokens: LONGEST_REPLY,
      ...reasoning,
      stream: true,
      stream_options: { include_usage: true },
      ...extra,
    },
    { returnRawResponse: true },
  );
};
type ChatUsage = { prompt_tokens?: number; completion_tokens?: number } | null;
const counted = (u: ChatUsage | undefined): Usage =>
  u && { input_tokens: u.prompt_tokens, output_tokens: u.completion_tokens };
function hearCloudflare(data: string): Heard {
  const e = JSON.parse(data) as {
    choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
    usage?: ChatUsage;
    error?: { message?: string } | string;
  };
  if (e.error) return { error: typeof e.error === "string" ? e.error : (e.error.message ?? "unknown error") };
  return {
    text: e.choices?.[0]?.delta?.content ?? undefined,
    ended: e.choices?.[0]?.finish_reason,
    usage: counted(e.usage),
  };
}

async function structured<T>(env: Env, purpose: Purpose, ask: StructuredPrompt): Promise<T> {
  // The model is held to the schema but not told about it. Left out of the prompt, it tries to leave out fields, cannot, and writes spaces without end.
  const told = {
    ...ask,
    instructions: `${ask.instructions}\nAnswer with JSON that follows this JSON Schema:\n${JSON.stringify(ask.schema)}`,
  };
  const res = await requestCloudflare(env, told, {
    response_format: {
      type: "json_schema",
      json_schema: { name: ask.name, strict: true, schema: ask.schema },
    },
  });
  const { text, ended } = await listen(env, purpose, res, hearCloudflare);
  if (ended !== "stop" || !text)
    throw new Error(`The AI server stopped early: ${ended === "stop" ? "empty reply" : ended}`);
  return JSON.parse(text) as T;
}

export const cloudflare: LanguageProvider = {
  model: cloudflareModel,
  promptCharacters: 80_000,
  stream: requestCloudflare,
  decode: hearCloudflare,
  structured,
};
