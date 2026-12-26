import type { Runtime } from "../../aiConfig";
import { chat } from "../../knowledge/chat";
import { cloudflare } from "./cloudflare";
import type { LanguageProvider, Purpose, StructuredPrompt } from "./contract";
import { logUsage } from "./stream";

const options = (env: Runtime) => ({
  url: env.OPENAI_BASE_URL!,
  key: env.OPENAI_API_KEY!,
  model: env.SUMMARY_MODEL!,
  effort: env.aiEffort,
});

export const completions: LanguageProvider = {
  model: (env) => options(env).model,
  promptCharacters: 80_000,
  async stream(env, ask) {
    const { url, key, model, effort } = options(env);
    return fetch(url.replace(/\/+$/, "") + "/chat/completions", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(90000),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        reasoning_effort: effort,
        stream: true,
        stream_options: { include_usage: true },
        messages: [
          { role: "system", content: ask.instructions },
          ...(Array.isArray(ask.input) ? ask.input : [{ role: "user", content: ask.input }]),
        ],
      }),
    });
  },
  decode: cloudflare.decode,
  async structured<T>(env: Env, purpose: Purpose, ask: StructuredPrompt): Promise<T> {
    const usage = { input: 0, output: 0 };
    try {
      // Keep the Knowledge prompt identical to the one used by the evaluation runner.
      const instructions =
        purpose.kind === "knowledge"
          ? ask.instructions
          : ask.instructions +
            "\nReturn only a JSON object matching this JSON schema:\n" +
            JSON.stringify(ask.schema);
      return (await chat(
        options(env),
        usage,
      )({
        ...ask,
        instructions,
        input: typeof ask.input === "string" ? ask.input : JSON.stringify(ask.input),
      })) as T;
    } finally {
      await logUsage(env, purpose, { input_tokens: usage.input, output_tokens: usage.output });
    }
  },
};
