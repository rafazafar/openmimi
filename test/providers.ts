/** The model each AI server knows. `router.test` is someone's own server. */
const MODELS: Record<string, string> = { "https://router.test/v1/responses": "house-model", "https://api.openai.com/v1/responses": "gpt-6.2-sol" };
/** Stand-ins for ElevenLabs and the AI servers. The uploaded audio's first line chooses the behavior. */
const say = (text: string, speaker: string, at: number) => [...text].map((ch, i) => ({ text: ch, start: at + i * 0.1, end: at + (i + 1) * 0.1, type: "word", speaker_id: speaker }));

export async function providers(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.href === "https://api.elevenlabs.io/v1/speech-to-text") {
    if (request.headers.get("xi-api-key") !== "el-test") return Response.json({ detail: { message: "Invalid API key" } }, { status: 401 });
    // Parsing proves the hand-built streaming upload is a valid form.
    const form = await new Response(await request.arrayBuffer(), { headers: { "content-type": request.headers.get("content-type")! } }).formData();
    const audio = await (form.get("file") as unknown as Blob).text();
    if (audio.startsWith("REJECT")) return Response.json({ detail: { message: "Unsupported audio" } }, { status: 400 });
    if (audio.startsWith("SILENT")) return Response.json({ words: [], audio_duration_secs: 5 });
    const echo = `${form.get("language_code")}/${form.getAll("secondary_language_codes").join(",")}/${audio.length}`;
    return Response.json({
      audio_duration_secs: 12.5, speaker_names: { speaker_1: "Emma" },
      words: [...say("リリースは金曜日です。", "speaker_0", 0), { text: " ", start: 1.1, end: 1.1, type: "spacing", speaker_id: "speaker_0" }, ...say("Sounds good.", "speaker_1", 2), ...say(echo, "speaker_0", 5)],
    });
  }
  if (MODELS[url.href]) {
    const body = (await request.json()) as { input: string; model: string };
    if (body.model !== MODELS[url.href]) return Response.json({ error: { message: `No model ${body.model}` } }, { status: 404 });
    if (body.input.includes("/400000")) return Response.json({ error: { message: "Bad key" } }, { status: 401 });
    const summary = { title: "リリース会議", overview: body.input, topics: [], decisions: [{ text: "金曜日にリリース", segment: 0 }], actions: [{ text: "告知", owner: "Emma", due: null, segment: 99 }] };
    return Response.json({ status: "completed", output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(summary) }] }] });
  }
  return new Response(`Unexpected request to ${url}`, { status: 599 });
}
