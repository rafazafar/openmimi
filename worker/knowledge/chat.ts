import type { Request } from "./engine.ts";
export type Meter = { input: number; output: number };
export type Settings = { url: string; key: string; model: string; effort?: string };
export function chat(config: Settings, meter: Meter) {
  return async (request: Request) => {
    const response = await fetch(config.url.replace(/\/+$/, "") + "/chat/completions", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(90000),
      headers: { Authorization: "Bearer " + config.key, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: config.model,
        reasoning_effort: config.effort || undefined,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: request.instructions },
          { role: "user", content: request.input },
        ],
      }),
    });
    if (!response.ok) {
      // Raw errors can contain credentials or transcript text. Return only a safe category.
      const subscription = response.status === 403 && /subscription/i.test(await response.text());
      throw new Error("Provider returned HTTP " + response.status + (subscription ? " (subscription)" : ""));
    }
    const data = (await response.json()) as {
      choices?: { finish_reason: string; message: { content: string } }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };
    meter.input += data.usage?.prompt_tokens ?? 0;
    meter.output += data.usage?.completion_tokens ?? 0;
    const answer = data.choices?.[0];
    if (answer?.finish_reason !== "stop") throw new Error("Incomplete response");
    return JSON.parse(answer.message.content) as unknown;
  };
}
