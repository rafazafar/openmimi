import { failure } from "../failure";
import type { Heard, Usage, Purpose } from "./contract";
export const logUsage = (env: Env, p: Purpose, u: Usage) => {
  if (p.meter) {
    p.meter.input += u?.input_tokens ?? 0;
    p.meter.output += u?.output_tokens ?? 0;
  }
  return env.DB.prepare(
    "INSERT INTO ai_usage (user_id, kind, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(p.user, p.kind, u?.input_tokens ?? 0, u?.output_tokens ?? 0, Date.now())
    .run()
    .then(
      () => undefined,
      (e) => console.error("AI usage was not saved", e),
    );
};
/** Reads a streamed reply to its end. Stops early, keeping what there is, once `onText` fails because nobody is reading. */
export async function listen(
  env: Env,
  purpose: Purpose,
  res: Response,
  hear: (data: string) => Heard,
  onText?: (t: string) => Promise<void>,
): Promise<{ text: string; ended: string }> {
  if (!res.ok || !res.body) throw await failure("The AI server", res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "",
    waiting = "",
    usage: Usage,
    ended = "";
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
          if (/\s{500}$/.test(text.slice(-500))) {
            await reader.cancel();
            throw new Error("The AI server stopped early: the reply ran on without text");
          }
          try {
            await onText?.(e.text);
          } catch {
            await reader.cancel();
            return { text, ended };
          }
        }
        usage = e.usage ?? usage;
        ended = e.ended ?? ended;
      }
    }
  } finally {
    await logUsage(env, purpose, usage);
  }
  if (!ended) throw new Error("The AI server stopped early: the connection was closed");
  return { text, ended };
}
