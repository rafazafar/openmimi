import type { Runtime } from "./aiConfig";
import { completions } from "./providers/language/chat";
import { openai } from "./providers/language/openai";
import { cloudflare } from "./providers/language/cloudflare";
import { listen } from "./providers/language/stream";
import type { LanguageProvider, Message, Purpose, StructuredPrompt } from "./providers/language/contract";
export type { Message, Purpose } from "./providers/language/contract";

const provider = (env: Runtime): LanguageProvider =>
  env.aiProtocol === "chat" ? completions : env.OPENAI_API_KEY ? openai : cloudflare;
export const roomFor = (env: Env) => provider(env).promptCharacters;
export const modelName = (env: Env) => provider(env).model(env).split("/").pop()!;
/** Without a key the AI features run on Workers AI. They are off only when the `ai` binding is removed as well. */
export const hasAi = (env: Env) => Boolean(env.OPENAI_API_KEY || env.AI);
/** Asks for free text and hands it on as it is written. */
export async function streamed(
  env: Runtime,
  purpose: Purpose,
  ask: { instructions: string; input: Message[] },
  onText: (t: string) => Promise<void>,
): Promise<string> {
  const model = provider(env);
  try {
    return (await listen(env, purpose, await model.stream(env, ask), model.decode, onText)).text;
  } catch (error) {
    if (env.managedAI || env.aiProtocol === "chat")
      throw new Error("The AI provider could not complete the request.");
    throw error;
  }
}
export const object = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

/** Asks for an answer in a fixed shape. */
export async function structured<T>(env: Runtime, purpose: Purpose, ask: StructuredPrompt): Promise<T> {
  try {
    return await provider(env).structured<T>(env, purpose, ask);
  } catch (error) {
    if (
      (env.managedAI || env.aiProtocol === "chat") &&
      !(error instanceof Error && /^Provider returned HTTP \d+(?: \(subscription\))?$/.test(error.message))
    )
      throw new Error("The AI provider could not complete the request.");
    throw error;
  }
}

export { logUsage } from "./providers/language/stream";
