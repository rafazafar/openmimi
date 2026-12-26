export type Message = { role: "user" | "assistant"; content: string };
/** Who asked and what for, so the usage page can add it up. */
export type Purpose = {
  kind: "minutes" | "ask" | "translate" | "insights" | "knowledge";
  user: string | null;
  meter?: { input: number; output: number };
};
export type Usage = { input_tokens?: number; output_tokens?: number } | null | undefined;
/** What one event of a stream says, whoever sent it. */
export type Heard = {
  text?: string;
  usage?: Usage;
  /** Why it ended. */ ended?: string | null;
  error?: string;
};

export type Prompt = { instructions: string; input: string | Message[] };
export type StructuredPrompt = Prompt & { name: string; schema: unknown };
export interface LanguageProvider {
  model(env: Env): string;
  promptCharacters: number;
  stream(env: Env, ask: Prompt): Promise<Response>;
  decode(data: string): Heard;
  structured<T>(env: Env, purpose: Purpose, ask: StructuredPrompt): Promise<T>;
}
