import { NonRetryableError } from "cloudflare:workflows";

/** Turns a failed provider reply into an error a person can act on. Only rate limits and outages are worth retrying. */
export async function failure(provider: string, res: Response): Promise<Error> {
  const body = (await res.text()).slice(0, 500);
  let detail = body;
  try {
    const j = JSON.parse(body) as { detail?: { message?: string } | string; error?: { message?: string } };
    detail = j.error?.message ?? (typeof j.detail === "string" ? j.detail : j.detail?.message) ?? body;
  } catch { /* not JSON: show the text as it is */ }
  const message = `${provider} returned ${res.status}: ${detail}`;
  return res.status === 429 || res.status === 408 || res.status >= 500 ? new Error(message) : new NonRetryableError(message);
}

/** The address and model are secrets, not `vars`, so that a private server is not named in the repository. */
const aiServer = (env: Env) => ({ url: (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""), model: env.SUMMARY_MODEL || "gpt-6.2-sol" });

export type Message = { role: "user" | "assistant"; content: string };
/** Who asked and what for, so the usage page can add it up. */
export type Purpose = { kind: "minutes" | "ask" | "translate" | "insights"; user: string | null };
type Usage = { input_tokens?: number; output_tokens?: number } | null | undefined;
type Reply = { status: string; usage?: Usage; incomplete_details?: { reason?: string } | null; output: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[] };

const request = (env: Env, body: Record<string, unknown>) => {
  const { url, model } = aiServer(env);
  return fetch(`${url}/responses`, { method: "POST", headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ model, store: false, ...body }) });
};
export const logUsage = (env: Env, p: Purpose, u: Usage) =>
  env.DB.prepare("INSERT INTO ai_usage (user_id, kind, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?)").bind(p.user, p.kind, u?.input_tokens ?? 0, u?.output_tokens ?? 0, Date.now()).run().then(() => undefined, (e) => console.error("AI usage was not saved", e));

export const object = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

/** Asks for an answer in a fixed shape. */
export async function structured<T>(env: Env, purpose: Purpose, ask: { name: string; schema: unknown; instructions: string; input: string | Message[] }): Promise<T> {
  const res = await request(env, { instructions: ask.instructions, input: ask.input, text: { format: { type: "json_schema", name: ask.name, strict: true, schema: ask.schema } } });
  if (!res.ok) throw await failure("The AI server", res);
  const reply = (await res.json()) as Reply, parts = reply.output.flatMap((o) => o.content ?? []);
  await logUsage(env, purpose, reply.usage);
  const refusal = parts.find((p) => p.type === "refusal")?.refusal;
  if (refusal) throw new NonRetryableError(`The AI server declined: ${refusal}`);
  if (reply.status !== "completed") throw new Error(`The AI server stopped early: ${reply.incomplete_details?.reason ?? reply.status}`);
  return JSON.parse(parts.filter((p) => p.type === "output_text").map((p) => p.text).join("")) as T;
}
