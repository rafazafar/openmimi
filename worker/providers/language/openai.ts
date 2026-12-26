import type { Runtime } from "../../aiConfig";
import type { Heard, Usage, Purpose, LanguageProvider, StructuredPrompt } from "./contract";
import { NonRetryableError } from "cloudflare:workflows";
import { failure } from "../failure";
import { logUsage } from "./stream";
/** The address and model are secrets, not `vars`, so that a private server is not named in the repository. */
const aiServer = (env: Env) => ({
  url: (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
  model: env.SUMMARY_MODEL || "gpt-6.2-sol",
});
type Reply = {
  status: string;
  usage?: Usage;
  incomplete_details?: { reason?: string } | null;
  output: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
};

const request = (env: Runtime, body: Record<string, unknown>) => {
  const { url, model } = aiServer(env);
  return fetch(`${url}/responses`, {
    method: "POST",
    redirect: "manual",
    headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      store: false,
      reasoning: env.aiEffort ? { effort: env.aiEffort } : undefined,
      ...body,
    }),
  });
};
/** The same request to Workers AI, which speaks Chat Completions. Always streams, because a reply that takes a minute to arrive whole is cut off. */
function hearOpenAi(data: string): Heard {
  const e = JSON.parse(data) as {
    type: string;
    delta?: string;
    message?: string;
    response?: { usage?: Usage; error?: { message?: string } | null };
  };
  if (e.type === "response.output_text.delta" || e.type === "response.refusal.delta")
    return { text: e.delta };
  if (e.type === "response.completed" || e.type === "response.incomplete")
    return { usage: e.response?.usage, ended: e.type };
  if (e.type === "response.failed" || e.type === "error")
    return { error: e.response?.error?.message ?? e.message ?? "unknown error" };
  return {};
}
async function structured<T>(env: Env, purpose: Purpose, ask: StructuredPrompt): Promise<T> {
  const res = await request(env, {
    instructions: ask.instructions,
    input: ask.input,
    text: { format: { type: "json_schema", name: ask.name, strict: true, schema: ask.schema } },
  });
  if (!res.ok) throw await failure("The AI server", res);
  const reply = (await res.json()) as Reply,
    parts = reply.output.flatMap((o) => o.content ?? []);
  await logUsage(env, purpose, reply.usage);
  const refusal = parts.find((p) => p.type === "refusal")?.refusal;
  if (refusal) throw new NonRetryableError(`The AI server declined: ${refusal}`);
  if (reply.status !== "completed")
    throw new Error(`The AI server stopped early: ${reply.incomplete_details?.reason ?? reply.status}`);
  return JSON.parse(
    parts
      .filter((p) => p.type === "output_text")
      .map((p) => p.text)
      .join(""),
  ) as T;
}

export const openai: LanguageProvider = {
  model: (env) => aiServer(env).model,
  promptCharacters: 160_000,
  stream: (env, ask) => request(env, { ...ask, stream: true }),
  decode: hearOpenAi,
  structured,
};
