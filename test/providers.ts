import { recorderProvider } from "./recorders/providers.ts";
/** The model each AI server knows. `router.test` is someone's own server. */
const MODELS: Record<string, string> = {
  "https://router.test/v1/responses": "house-model",
  "https://api.openai.com/v1/responses": "gpt-6.2-sol",
};
/** Stand-ins for ElevenLabs and the AI servers. The uploaded audio's first line chooses the behavior. */
const say = (text: string, speaker: string, at: number) =>
  [...text].map((ch, i) => ({
    text: ch,
    start: at + i * 0.1,
    end: at + (i + 1) * 0.1,
    type: "word",
    speaker_id: speaker,
  }));

export async function providers(request: Request): Promise<Response> {
  const recording = await recorderProvider(request);
  if (recording) return recording;
  const url = new URL(request.url);
  if (url.href === "https://api.elevenlabs.io/v1/speech-to-text") {
    if (request.headers.get("xi-api-key") !== "el-test")
      return Response.json({ detail: { message: "Invalid API key" } }, { status: 401 });
    // Parsing proves the hand-built streaming upload is a valid form.
    const form = await new Response(await request.arrayBuffer(), {
      headers: { "content-type": request.headers.get("content-type")! },
    }).formData();
    const link = form.get("source_url") as string | null;
    if (link?.includes("private"))
      return Response.json(
        { detail: { message: "Failed to download the file from the provided URL" } },
        { status: 400 },
      );
    if (Boolean(link) === form.has("file"))
      return Response.json(
        { detail: { message: "Exactly one of file and source_url must be given" } },
        { status: 400 },
      );
    const audio = link ?? (await (form.get("file") as unknown as Blob).text());
    // Stands in for a server whose /p is behind a sign-in page.
    if (link?.startsWith("https://closed.test/"))
      return Response.json(
        { detail: { message: "Failed to download the file from the provided URL" } },
        { status: 400 },
      );
    // Slow enough to visit the address meanwhile.
    if (link?.includes("/p/recording/")) await new Promise((done) => setTimeout(done, 1500));
    if (link?.includes("/p/recording/"))
      return Response.json({ audio_duration_secs: 1440, words: say(link, "speaker_0", 0) });
    if (audio.startsWith("REJECT"))
      return Response.json({ detail: { message: "Unsupported audio" } }, { status: 400 });
    if (audio.startsWith("SILENT")) return Response.json({ words: [], audio_duration_secs: 5 });
    const terms = form.getAll("keyterms") as string[];
    if (terms.includes("REFUSED"))
      return Response.json(
        { detail: { message: "Each keyword can contain at most 4 spaces, but some contain 5." } },
        { status: 400 },
      );
    const echo = `${form.get("language_code")}/${form.getAll("secondary_language_codes").join(",")}/${audio.length}${terms.map((t) => `/${t}`).join("")}`;
    return Response.json({
      audio_duration_secs: 12.5,
      speaker_names: { speaker_1: "Emma" },
      words: [
        ...say("リリースは金曜日です。", "speaker_0", 0),
        { text: " ", start: 1.1, end: 1.1, type: "spacing", speaker_id: "speaker_0" },
        ...say("Sounds good.", "speaker_1", 2),
        ...say(echo, "speaker_0", 5),
      ],
    });
  }
  if (url.pathname === "/v1/single-use-token/realtime_scribe") return Response.json({ token: "once" });
  if (url.hostname === "www.youtube.com") return Response.json({ title: "Me at the zoo" });
  if (url.hostname === "files.test") {
    if (url.pathname === "/moved") return Response.redirect("https://files.test/talk.mp3?signed=1", 302);
    if (url.pathname === "/inside") return Response.redirect("http://169.254.169.254/latest", 302);
    if (url.pathname === "/page")
      return new Response("<html>", { headers: { "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/talk.mp3")
      return new Response("linked audio", {
        headers: {
          "content-type": "application/octet-stream",
          "content-disposition": "attachment; filename*=UTF-8''%E4%BC%9A%E8%AD%B0.mp3",
        },
      });
    return new Response("no", {
      status: url.pathname === "/doc" ? 200 : 403,
      headers: { "content-type": "application/pdf" },
    });
  }
  if (MODELS[url.href]) {
    const body = (await request.json()) as {
      input: string;
      model: string;
      instructions: string;
      stream?: boolean;
      text?: { format: { name: string } };
    };
    if (body.model !== MODELS[url.href])
      return Response.json({ error: { message: `No model ${body.model}` } }, { status: 404 });
    if (
      body.input.includes("/400000") ||
      (body.input.includes("/400001") && body.instructions.includes("minutes into Japanese"))
    )
      return Response.json({ error: { message: "Bad key" } }, { status: 401 });
    const json = (x: unknown) =>
      Response.json({
        status: "completed",
        usage: { input_tokens: 100, output_tokens: 20 },
        output: [
          { type: "reasoning" },
          { type: "message", content: [{ type: "output_text", text: JSON.stringify(x) }] },
        ],
      });
    if (body.stream) {
      // Repeats the first line of every record it was given, then the question.
      const reply =
        [...body.instructions.matchAll(/^\[\d+@[\d:]+\] .*$/gm)]
          .map((x) => x[0])
          .slice(0, 3)
          .join("\n") +
        `\nQ: ${(body.input as unknown as { content: string }[]).map((x) => x.content).join(" | ")}`;
      const events = [
        ...reply.match(/[^]{1,7}/g)!.map((delta) => ({ type: "response.output_text.delta", delta })),
        reply.includes("BREAK")
          ? { type: "error", message: "overloaded" }
          : { type: "response.completed", response: { usage: { input_tokens: 7, output_tokens: 3 } } },
      ];
      const all = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
      return new Response(
        new ReadableStream({
          start(c) {
            const bytes = new TextEncoder().encode(all);
            for (let i = 0; i < bytes.length; i += 11) c.enqueue(bytes.slice(i, i + 11));
            c.close();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    }
    if (body.text?.format.name === "project_changes") {
      const { transcript } = JSON.parse(body.input) as { transcript: { text: string }[] };
      const line = transcript[0]!.text;
      if (line === "Mention draft") {
        const [draft] = JSON.parse(body.input).existing;
        return json({ changes: draft?.paused ? [{ ...draft, relation: "mention", segment: 0 }] : [] });
      }
      if (line === "Define PRA" || line === "Dispute PRA") {
        const conflict = line === "Dispute PRA";
        return json({
          changes: [
            {
              kind: "term",
              title: "PRA",
              detail: conflict ? "Post-release audit" : "Pre-release audit",
              owner: "",
              due: "",
              status: "open",
              relation: conflict ? "conflict" : "update",
              target: conflict ? "1" : "",
              segment: 0,
            },
          ],
        });
      }
      return json({
        changes: [
          {
            kind: "action",
            title: "Draft",
            detail: line,
            owner: "Ada",
            relation: line === "Conflict" ? "conflict" : "update",
            due: ["Moved", "Conflict", "Proposal"].includes(line) ? "2027-01-17" : "2027-01-10",
            status: line === "Proposal" ? "proposed" : line === "Complete" ? "resolved" : "open",
            target: line === "Conflict" ? "1" : "",
            segment: line === "Invalid" ? 99 : 0,
          },
        ],
      });
    }
    if (body.text?.format.name === "translation")
      return body.input.includes("UNTRANSLATABLE")
        ? Response.json({ error: { message: "Too hard" } }, { status: 400 })
        : json({
            lines: (JSON.parse(body.input) as { lines: { idx: number; text: string }[] }).lines.map((l) => ({
              idx: l.idx,
              text: `${/into (\w+)/.exec(body.instructions)![1]}: ${l.text}`,
            })),
          });
    if (body.text?.format.name === "plan") return json({ records: [2, 99], searches: ["sounds"] });
    if (body.text?.format.name === "insights")
      return json({
        insights: [
          { kind: "risk", text: "誰も担当していません。", segment: 1 },
          { kind: "question", text: "日程は？", segment: 42 },
        ],
      });
    // Echoes what it was given, so tests can see what the server asked for.
    const summary = {
      title: "リリース会議",
      sections: [
        {
          heading: "概要",
          blocks: [
            { kind: "text", text: body.input, segment: null },
            { kind: "text", text: body.instructions, segment: null },
          ],
        },
        { heading: "決定事項", blocks: [{ kind: "bullet", text: "金曜日にリリース", segment: 0 }] },
        { heading: "空", blocks: [] },
        { heading: "アクション", blocks: [{ kind: "todo", text: "Emma: 告知", segment: 99 }] },
      ],
    };
    return Response.json({
      status: "completed",
      usage: { input_tokens: 100, output_tokens: 20 },
      output: [
        { type: "reasoning" },
        { type: "message", content: [{ type: "output_text", text: JSON.stringify(summary) }] },
      ],
    });
  }
  return new Response(`Unexpected request to ${url}`, { status: 599 });
}
