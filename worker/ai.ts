import { NonRetryableError } from "cloudflare:workflows";

/** Workers AI codes for a spent daily allowance. The documentation says 3036, the service sends 4006. */
const NO_ALLOWANCE = new Set([3036, 4006]);

/** Turns a failed provider reply into an error a person can act on. Only rate limits and outages are worth retrying. */
export async function failure(provider: string, res: Response): Promise<Error> {
  const body = (await res.text()).slice(0, 2000);
  let detail = body.slice(0, 500);
  try {
    const j = JSON.parse(body) as { detail?: { message?: string } | string; error?: { message?: string }; description?: string; internalCode?: number };
    if (j.internalCode && NO_ALLOWANCE.has(j.internalCode)) return new NonRetryableError("Today's free Cloudflare Workers AI allowance is used up. Try again after 00:00 UTC, or upgrade to the Workers Paid plan.");
    detail = j.error?.message ?? j.description ?? (typeof j.detail === "string" ? j.detail : j.detail?.message) ?? detail;
  } catch { /* not JSON: show the text as it is */ }
  const message = `${provider} returned ${res.status}: ${detail}`;
  return res.status === 429 || res.status === 408 || res.status >= 500 ? new Error(message) : new NonRetryableError(message);
}

/** The address and model are secrets, not `vars`, so that a private server is not named in the repository. */
const aiServer = (env: Env) => ({ url: (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""), model: env.SUMMARY_MODEL || "gpt-6.2-sol" });

/** Runs on Cloudflare without a key. Gemma 4 26B has a larger context, but took over a minute to write minutes and was cut off. */
const CLOUDFLARE_MODEL = "@cf/openai/gpt-oss-120b";
/** Characters of records that fit in one prompt. Japanese takes about one token a character, and the model on Cloudflare reads 128,000. */
export const roomFor = (env: Env) => (env.OPENAI_API_KEY ? 160_000 : 80_000);
/** Workers AI may stop after a few hundred tokens unless it is told otherwise. */
const LONGEST_REPLY = 16_000;
/** Without a key the AI features run on Workers AI. They are off only when the `ai` binding is removed as well. */
export const hasAi = (env: Env) => Boolean(env.OPENAI_API_KEY || env.AI);
/** Without a key, only a Workers AI model will do. A name meant for OpenAI means nothing there. */
const cloudflareModel = (env: Env) => (env.SUMMARY_MODEL?.startsWith("@cf/") ? env.SUMMARY_MODEL : CLOUDFLARE_MODEL) as typeof CLOUDFLARE_MODEL;
/** The model in use, as people know it, without the route in front, as in `openai/gpt-6.2-sol`. */
export const modelName = (env: Env) => (env.OPENAI_API_KEY ? aiServer(env).model : cloudflareModel(env)).split("/").pop()!;

export type Message = { role: "user" | "assistant"; content: string };
/** Who asked and what for, so the usage page can add it up. */
export type Purpose = { kind: "minutes" | "ask" | "translate" | "insights"; user: string | null };
type Usage = { input_tokens?: number; output_tokens?: number } | null | undefined;
type Reply = { status: string; usage?: Usage; incomplete_details?: { reason?: string } | null; output: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[] };

const request = (env: Env, body: Record<string, unknown>) => {
  const { url, model } = aiServer(env);
  return fetch(`${url}/responses`, { method: "POST", headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ model, store: false, ...body }) });
};
/** The same request to Workers AI, which speaks Chat Completions. Always streams, because a reply that takes a minute to arrive whole is cut off. */
const requestCloudflare = (env: Env, ask: { instructions: string; input: string | Message[] }, extra: Record<string, unknown> = {}) => {
  const input: Message[] = typeof ask.input === "string" ? [{ role: "user", content: ask.input }] : ask.input;
  return env.AI.run(cloudflareModel(env), { messages: [{ role: "system", content: ask.instructions }, ...input], max_completion_tokens: LONGEST_REPLY, reasoning_effort: "medium", stream: true, stream_options: { include_usage: true }, ...extra }, { returnRawResponse: true });
};
type ChatUsage = { prompt_tokens?: number; completion_tokens?: number } | null;
const counted = (u: ChatUsage | undefined): Usage => u && { input_tokens: u.prompt_tokens, output_tokens: u.completion_tokens };

export const logUsage = (env: Env, p: Purpose, u: Usage) =>
  env.DB.prepare("INSERT INTO ai_usage (user_id, kind, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?)").bind(p.user, p.kind, u?.input_tokens ?? 0, u?.output_tokens ?? 0, Date.now()).run().then(() => undefined, (e) => console.error("AI usage was not saved", e));

/** What one event of a stream says, whoever sent it. */
type Heard = { text?: string; usage?: Usage; /** Why it ended. */ ended?: string | null; error?: string };
function hearOpenAi(data: string): Heard {
  const e = JSON.parse(data) as { type: string; delta?: string; message?: string; response?: { usage?: Usage; error?: { message?: string } | null } };
  if (e.type === "response.output_text.delta" || e.type === "response.refusal.delta") return { text: e.delta };
  if (e.type === "response.completed" || e.type === "response.incomplete") return { usage: e.response?.usage, ended: e.type };
  if (e.type === "response.failed" || e.type === "error") return { error: e.response?.error?.message ?? e.message ?? "unknown error" };
  return {};
}
function hearCloudflare(data: string): Heard {
  const e = JSON.parse(data) as { choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[]; usage?: ChatUsage; error?: { message?: string } | string };
  if (e.error) return { error: typeof e.error === "string" ? e.error : e.error.message ?? "unknown error" };
  return { text: e.choices?.[0]?.delta?.content ?? undefined, ended: e.choices?.[0]?.finish_reason, usage: counted(e.usage) };
}

/** Reads a streamed reply to its end. Stops early, keeping what there is, once `onText` fails because nobody is reading. */
async function listen(env: Env, purpose: Purpose, res: Response, hear: (data: string) => Heard, onText?: (t: string) => Promise<void>): Promise<{ text: string; ended: string }> {
  if (!res.ok || !res.body) throw await failure("The AI server", res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "", waiting = "", usage: Usage, ended = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (waiting + value).split("\n");
      waiting = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
        const e = hear(line.slice(5));
        if (e.error) throw new Error(`The AI server stopped early: ${e.error}`);
        if (e.text) {
          text += e.text;
          if (/\s{500}$/.test(text.slice(-500))) { await reader.cancel(); throw new Error("The AI server stopped early: the reply ran on without text"); }
          try { await onText?.(e.text); } catch { await reader.cancel(); return { text, ended }; }
        }
        usage = e.usage ?? usage; ended = e.ended ?? ended;
      }
    }
  } finally { await logUsage(env, purpose, usage); }
  if (!ended) throw new Error("The AI server stopped early: the connection was closed");
  return { text, ended };
}
/** Asks for free text and hands it on as it is written. */
export async function streamed(env: Env, purpose: Purpose, ask: { instructions: string; input: Message[] }, onText: (t: string) => Promise<void>): Promise<string> {
  const reply = env.OPENAI_API_KEY ? listen(env, purpose, await request(env, { ...ask, stream: true }), hearOpenAi, onText) : listen(env, purpose, await requestCloudflare(env, ask), hearCloudflare, onText);
  return (await reply).text;
}

export const object = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

/** Asks for an answer in a fixed shape. */
export async function structured<T>(env: Env, purpose: Purpose, ask: { name: string; schema: unknown; instructions: string; input: string | Message[] }): Promise<T> {
  if (!env.OPENAI_API_KEY) return structuredCloudflare(env, purpose, ask);
  const res = await request(env, { instructions: ask.instructions, input: ask.input, text: { format: { type: "json_schema", name: ask.name, strict: true, schema: ask.schema } } });
  if (!res.ok) throw await failure("The AI server", res);
  const reply = (await res.json()) as Reply, parts = reply.output.flatMap((o) => o.content ?? []);
  await logUsage(env, purpose, reply.usage);
  const refusal = parts.find((p) => p.type === "refusal")?.refusal;
  if (refusal) throw new NonRetryableError(`The AI server declined: ${refusal}`);
  if (reply.status !== "completed") throw new Error(`The AI server stopped early: ${reply.incomplete_details?.reason ?? reply.status}`);
  return JSON.parse(parts.filter((p) => p.type === "output_text").map((p) => p.text).join("")) as T;
}
async function structuredCloudflare<T>(env: Env, purpose: Purpose, ask: { name: string; schema: unknown; instructions: string; input: string | Message[] }): Promise<T> {
  // The model is held to the schema but not told about it. Left out of the prompt, it tries to leave out fields, cannot, and writes spaces without end.
  const told = { ...ask, instructions: `${ask.instructions}\nAnswer with JSON that follows this JSON Schema:\n${JSON.stringify(ask.schema)}` };
  const res = await requestCloudflare(env, told, { response_format: { type: "json_schema", json_schema: { name: ask.name, strict: true, schema: ask.schema } } });
  const { text, ended } = await listen(env, purpose, res, hearCloudflare);
  if (ended !== "stop" || !text) throw new Error(`The AI server stopped early: ${ended === "stop" ? "empty reply" : ended}`);
  return JSON.parse(text) as T;
}
