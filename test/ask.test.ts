import { meetingRow } from "./factories/meeting";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { AskEvent, Chat, ChatItem } from "../shared/ask";
import { talk } from "../shared/insights";
import type { Meeting } from "../shared/meetings";
import { idOf, person, serveKeys, type Someone } from "./people";

beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());
const emma = person("emma@example.com"),
  ken = person("ken@example.com");
const line = (idx: number, text: string) => ({
  idx,
  speaker: "speaker_0",
  start: idx * 65,
  end: idx * 65 + 5,
  text,
});
async function record(who: Someone, id: string, texts: string[], everyone = 0) {
  await meetingRow(id, {
    ownerId: await idOf(who),
    everyone,
    filename: `${id}.webm`,
    contentType: "audio/webm",
  }).run();
  await env.DB.prepare(
    "INSERT INTO segments SELECT ?1, value->>'idx', value->>'speaker', value->>'start', value->>'end', value->>'text' FROM json_each(?2)",
  )
    .bind(id, JSON.stringify(texts.map((t, i) => line(i, t))))
    .run();
}
const events = async (r: Response) =>
  (await r.text())
    .trim()
    .split("\n\n")
    .map((x) => JSON.parse(x.slice(6)) as AskEvent);
const answer = (e: AskEvent[]) => e.map((x) => (x.type === "text" ? x.text : "")).join("");

test("a question about one meeting is answered from its transcript and remembered", async () => {
  await record(emma, "budget", ["We have 300,000 yen.", "Keep it."]);
  const first = await emma("/ask", "POST", { question: "How much?", meeting: "budget" });
  expect(first.headers.get("content-type")).toBe("text/event-stream");
  const e = await events(first),
    chat = e[0] as Extract<AskEvent, { type: "chat" }>;
  expect(answer(e)).toBe(
    "[1@0:00] Speaker 1: We have 300,000 yen.\n[1@1:05] Speaker 1: Keep it.\nQ: How much?",
  );
  expect(e.at(-1)).toEqual({ type: "done", sources: [{ n: 1, id: "budget", name: "budget.webm" }] });
  const again = await events(await emma("/ask", "POST", { question: "And then?", chat: chat.id }));
  expect(answer(again)).toContain("Q: How much? | [1@0:00]");
  const saved = (await (await emma(`/chats/${chat.id}`)).json()) as Chat;
  expect(saved.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
  expect(((await (await emma("/chats?meeting=budget")).json()) as ChatItem[]).map((c) => c.title)).toEqual([
    "How much?",
  ]);
  expect(await (await emma("/chats")).json()).toEqual([]);
  expect(
    (await env.DB.prepare("SELECT sum(input_tokens) AS n FROM ai_usage WHERE kind = 'ask'").first<{
      n: number;
    }>())!.n,
  ).toBe(14);
  // Nobody else can read the chat, continue it, or ask about a private record.
  for (const r of [
    await ken(`/chats/${chat.id}`),
    await ken("/ask", "POST", { question: "x", chat: chat.id }),
    await ken("/ask", "POST", { question: "x", meeting: "budget" }),
    await ken(`/chats/${chat.id}`, "DELETE"),
  ])
    expect(r.status).toBe(404);
  expect((await emma(`/chats/${chat.id}`, "DELETE")).status).toBe(204);
});
test("a question about all records reads only what the person can open", async () => {
  await record(ken, "secret", ["Sounds like a merger."]);
  await record(emma, "older", ["The launch moved."], 2);
  await record(emma, "hello", ["Sounds good to me."], 2);
  // The stand-in picks record 2 and searches for "sounds".
  const mine = await events(await emma("/ask", "POST", { question: "What sounds good?" }));
  expect(answer(mine)).toContain("Sounds good to me.");
  expect(answer(mine)).toContain("The launch moved.");
  expect(JSON.stringify(mine)).not.toContain("merger");
  expect((mine.at(-1) as Extract<AskEvent, { type: "done" }>).sources.map((s) => s.id).sort()).toEqual([
    "hello",
    "older",
  ]);
});
test("a broken answer is reported, and keeps the question", async () => {
  await record(emma, "flaky", ["BREAK"]);
  const e = await events(await emma("/ask", "POST", { question: "BREAK?", meeting: "flaky" }));
  expect(e.at(-1)).toEqual({ type: "error", error: "The AI server stopped early: overloaded" });
  const chat = (await (await emma(`/chats/${(e[0] as { id: string }).id}`)).json()) as Chat;
  expect(chat.messages).toMatchObject([{ role: "user", content: "BREAK?" }]);
  expect((await emma("/ask", "POST", { question: " " })).status).toBe(400);
});
test("insights are written on request and kept", async () => {
  await record(emma, "noticed", ["Who does it?", "Someone."], 1);
  expect(((await (await emma("/meetings/noticed")).json()) as Meeting).insights).toBeNull();
  expect((await ken("/meetings/noticed/insights", "POST")).status).toBe(403);
  await emma("/meetings/noticed/insights", "POST");
  expect(((await (await ken("/meetings/noticed")).json()) as Meeting).insights).toEqual([
    { kind: "risk", text: "誰も担当していません。", segment: 1 },
    { kind: "question", text: "日程は？", segment: null },
  ]);
});
test("talk time is measured per speaker", () => {
  const s = (speaker: string, start: number, end: number, text: string, idx = start) => ({
    idx,
    speaker,
    start,
    end,
    text,
  });
  const t = talk(
    [
      s("a", 0, 30, "one two three"),
      s("a", 30, 60, "four five six"),
      s("b", 70, 90, "金曜日に公開します"),
      s("a", 90, 100, "ok"),
    ],
    120,
  );
  expect([t.total, t.silence, t.quiet]).toEqual([
    120,
    30,
    [
      [60, 70],
      [90 + 10, 120],
    ],
  ]);
  expect(t.speakers.map((x) => [x.speaker, x.seconds, x.turns, x.longest.seconds, x.pace.unit])).toEqual([
    ["a", 70, 2, 60, "words"],
    ["b", 20, 1, 20, "characters"],
  ]);
  expect(t.speakers[0]!.pace.value).toBe(6);
  expect(t.speakers.reduce((n, x) => n + x.share, 0)).toBeCloseTo(1);
});
test("earlier answers keep pointing at the same record, and trying again asks once", async () => {
  const who = person("zoe@example.com");
  await record(who, "zoe-1", ["Sounds fine."]);
  const e = await events(await who("/ask", "POST", { question: "What sounds?" })),
    chat = (e[0] as Extract<AskEvent, { type: "chat" }>).id,
    { sources } = e.at(-1) as Extract<AskEvent, { type: "done" }>;
  const old = sources.find((s) => s.id === "zoe-1")!.n;
  await env.DB.prepare("UPDATE meetings SET created_at = created_at + 5000 WHERE id = 'zoe-1'").run();
  await record(who, "zoe-2", ["Something else."]);
  await env.DB.prepare("UPDATE meetings SET created_at = created_at + 9000 WHERE id = 'zoe-2'").run();
  const list = (await (await who("/meetings")).json()) as { id: string }[],
    now = list.findIndex((m) => m.id === "zoe-1") + 1;
  expect(now).not.toBe(old);
  // A question that never got its answer.
  await env.DB.prepare("INSERT INTO messages (chat_id, role, content) VALUES (?, 'user', 'And now?')")
    .bind(chat)
    .run();
  const said = answer(await events(await who("/ask", "POST", { question: "And now?", chat })));
  expect(said.slice(said.indexOf("Q: "))).toContain(`[${now}@0:00]`);
  expect(said.slice(said.indexOf("Q: "))).not.toContain(`[${old}@0:00]`);
  const saved = (await (await who(`/chats/${chat}`)).json()) as Chat;
  expect(saved.messages.filter((m) => m.content === "And now?").length).toBe(1);
});
