import { openai } from "./providers/language/openai";
import { cloudflare } from "./providers/language/cloudflare";
import { listen } from "./providers/language/stream";
import type { LanguageProvider, Message, Purpose, StructuredPrompt } from "./providers/language/contract";
export type { Message, Purpose } from "./providers/language/contract";

const provider = (env: Env): LanguageProvider => (env.OPENAI_API_KEY ? openai : cloudflare);
export const roomFor = (env: Env) => provider(env).promptCharacters;
export const modelName = (env: Env) => provider(env).model(env).split("/").pop()!;
/** Without a key the AI features run on Workers AI. They are off only when the `ai` binding is removed as well. */
export const hasAi = (env: Env) => Boolean(env.OPENAI_API_KEY || env.AI);
/** Asks for free text and hands it on as it is written. */
export async function streamed(
  env: Env,
  purpose: Purpose,
  ask: { instructions: string; input: Message[] },
  onText: (t: string) => Promise<void>,
): Promise<string> {
  const model = provider(env);
  return (await listen(env, purpose, await model.stream(env, ask), model.decode, onText)).text;
}
export const object = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

/** Asks for an answer in a fixed shape. */
export function structured<T>(env: Env, purpose: Purpose, ask: StructuredPrompt): Promise<T> {
  return provider(env).structured<T>(env, purpose, ask);
}
