import { expect, test } from "vitest";
import { catalog } from "../../shared/recorders/catalog";
import { essential } from "../../shared/recorders/providers/essential/adapter";
import { mcp, mcpHttp } from "../../shared/recorders/mcp";
import { minutes, normalizeRecording } from "../../shared/recorders/normalize";
import { omi, omiRecording } from "../../shared/recorders/providers/omi/adapter";
import { oneMira } from "../../shared/recorders/providers/onemira/adapter";
import {
  plaud,
  plaudAudio,
  plaudDeveloperAudio,
  plaudEmbedded,
} from "../../shared/recorders/providers/plaud/adapter";
import { pocket, pocketEvent, verifyPocket } from "../../shared/recorders/providers/pocket/adapter";
import type { Fields, McpTransport } from "../../shared/recorders/ports";
import { parseOkf } from "../../shared/recorders/protocols/okf";
import { okfFile } from "./fixtures/hardware";
import { conversation, local, pocketHook } from "./fixtures/cloud";

test("seventeen paths describe ten families and require explicit opt-in for community protocols", () => {
  expect(new Set(catalog.map((v) => v.id)).size).toBe(17);
  expect(new Set(catalog.map((v) => v.provider)).size).toBe(10);
  for (const d of catalog) {
    expect(d.official).toBe(!d.unofficial);
    expect(Object.keys(d.capabilities)).toHaveLength(6);
    if (d.unofficial) expect(d.state).toBe("disabled");
    if (d.id.endsWith("-mcp")) expect(d.capabilities.audio).toBe(false);
    expect(d.experimental).toBe(d.provider === "hidock" || d.provider === "doway");
  }
  expect(plaudEmbedded.descriptor.state).toBe("stub");
  expect(Object.values(plaudEmbedded.descriptor.capabilities).some(Boolean)).toBe(false);
});
const base = { ...local, provider: "onemira" };
test("stable ordering moves translations and citations, including prototype-like speaker keys", () => {
  const m = normalizeRecording({
    ...base,
    segments: [
      { text: "B", speaker: "__proto__", start: 1, end: 2 },
      { text: "A", speaker: "a", start: 0, end: 1 },
      { text: "C", start: 1, end: 3 },
    ],
    speakers: { ["__proto__"]: "Bob" },
    translation: { language: "ja", lines: ["い", "あ", "う"] },
    summary: { title: "", sections: [{ heading: "", blocks: [{ kind: "text", text: "OK", segment: 0 }] }] },
  });
  expect(m.duration).toBe(3);
  expect(m.speakers).toEqual({ speaker_1: "Bob" });
  expect(m.segments.map((v) => [v.text, v.idx])).toEqual([
    ["A", 0],
    ["B", 1],
    ["C", 2],
  ]);
  expect(m.translation?.lines).toEqual(["あ", "い", "う"]);
  expect(m.summary?.sections[0]?.blocks[0]?.segment).toBe(1);
  expect(normalizeRecording(m)).toEqual(m);
  expect(normalizeRecording(base)).toMatchObject({ duration: null, timed: false });
});
test.each([
  { createdAt: -1 },
  { createdAt: 1e15 },
  { createdAt: 1.1 },
  { summaryLanguage: "auto" },
  { language: "fr" },
  { duration: Infinity },
  { segments: [] },
  { segments: [{ text: "hello", start: 2, end: 1 }] },
  { segments: [{ text: "hello", start: 0, end: NaN }] },
  { segments: [{ text: "a".repeat(20001) }] },
  { summary: minutes("x", "あ".repeat(5001)) },
  { summary: {} },
  { translation: { language: "ja", lines: [] } },
  { audio: { size: 3, filename: "../x.wav", contentType: "audio/wav" } },
  { title: "A".repeat(201) },
  { audio: { url: "https://example.org/recording" } },
  { segments: Array(20001).fill({ text: "a" }) },
])("invalid recording variant %# is rejected", (v) =>
  expect(() => normalizeRecording({ ...base, ...v })).toThrow(),
);
test("UTF-8 D1 value limits are stricter than character counts", () => {
  const summary = {
    title: "",
    sections: [
      { heading: "", blocks: Array(80).fill({ kind: "text", text: "音".repeat(5000), segment: null }) },
    ],
  };
  expect(() => normalizeRecording({ ...base, summary })).toThrow(/too large/);
});
test("verified HMAC vector covers whitespace and Japanese UTF-8 with strict hex and clock skew", async () => {
  // Generated independently with Python hmac.digest, SHA-256.
  const sig = "4cda0afbe7444e54c643139ba9c99b277412411a83b57555c34bf1cb925b68c2",
    now = 1700000000000;
  const verify = (mac = sig, stamp = String(now), time = now) =>
    verifyPocket("test", stamp, mac, new TextEncoder().encode(' {"text":"声"}'), time);
  expect(await verify()).toBe(true);
  for (const v of [sig.slice(2), "g" + sig.slice(1), sig + "00"]) expect(await verify(v)).toBe(false);
  expect(await verify(sig, String(now / 1000))).toBe(false);
  for (const d of [300001, -300001]) expect(await verify(sig, String(now), now + d)).toBe(false);
});
test("Omi uses distinct account collections, ignores discarded calls and maps completed tasks", async () => {
  const adapter = omi("test", async (url, init) => {
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer test");
    const u = new URL(url);
    expect(u.origin).toBe("https://api.omi.me");
    const row = { id: "1", content: "Idea", headline: "Day", overview: "Plans" };
    if (u.pathname.endsWith("/1")) return Response.json(row);
    expect(u.searchParams.get("offset")).toBe("2");
    return Response.json(u.pathname.endsWith("daily-summaries") ? { summaries: [row] } : [row]);
  });
  for (const kind of ["memories", "daily-summaries"]) {
    const page = await adapter.list!({ kind, limit: 1, cursor: "2" });
    expect(page.next).toBe("3");
    expect(await adapter.read!(page.items[0]!)).toMatchObject({
      kind,
      segments: [],
      summary: { title: "Day" },
    });
  }
  expect(omiRecording({ ...conversation, discarded: true })).toBeNull();
  const r = omiRecording(conversation)!;
  expect(r).toMatchObject({ duration: 60, language: "ja", speakers: { speaker_0: "Alice" } });
  expect(r.summary!.sections[0]!.blocks[1]).toMatchObject({ kind: "todo", done: true });
});
test("Pocket filters, detail flags, expiring URL refresh, and webhook parity", async () => {
  const calls: string[] = [];
  const adapter = pocket(
    "test",
    async (url, init) => {
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer test");
      expect(init.redirect).toBe("manual");
      const u = new URL(url);
      expect(url.startsWith("https://public.heypocketai.com/api/v1/public/recordings")).toBe(true);
      calls.push(u.pathname + u.search);
      if (u.pathname.endsWith("/audio-url"))
        return Response.json({ data: { audio_url: "https://cdn.test/media" } });
      if (u.pathname.endsWith("/test-id"))
        return Response.json({ success: true, data: { ...pocketHook, ...pocketHook.recording } });
      return Response.json({ data: [pocketHook.recording], pagination: { total_pages: 2 } });
    },
    () => 100,
  );
  const page = await adapter.list!({ start: "2025-01-01", tags: ["one", "two"] });
  expect(page.next).toBe("2");
  const r = await adapter.read!(page.items[0]!, { audio: true });
  expect(r!.summary).toEqual(pocketEvent(pocketHook)?.summary);
  expect(r!.summary!.sections.at(-1)!.blocks.map((b) => b.kind)).toEqual(["bullet", "todo"]);
  expect(r!.audio).toMatchObject({ kind: "url", expiresAt: 3600100 });
  if (r!.audio?.kind === "url") await r!.audio.refresh();
  expect(calls).toHaveLength(4);
  expect(calls[0]).toContain("page=1&limit=20&start_date=2025-01-01&tag_ids=one%2Ctwo");
  expect(calls[1]).toContain("include_transcript=true&include_summarizations=true");
  expect(calls[2]).toContain("/audio-url?expires_in=3600");
  expect(pocketEvent({ event: "recording.deleted" })).toBeNull();
  await expect(adapter.list!({ limit: 101 })).rejects.toThrow();
});

function mockMcp(results: Fields, readOnly = false) {
  const calls: string[] = [];
  const port: McpTransport = {
    async request({ id, method, params }) {
      const p = params as Fields;
      calls.push(String(p.name ?? method));
      const result =
        method === "initialize"
          ? { protocolVersion: "2025-06-18" }
          : method === "tools/list"
            ? {
                tools: Object.keys(results).map((name) => ({
                  name,
                  annotations: readOnly ? { readOnlyHint: true } : undefined,
                })),
              }
            : { content: [{ type: "text", text: JSON.stringify(results[String(p.name)]) }] };
      return { id, jsonrpc: "2.0", result };
    },
    async notify(message) {
      calls.push(String(message.method));
    },
    async close() {
      calls.push("close");
    },
  };
  return { port, calls };
}
test("Plaud hydrates text tools only and the CLI resolver refreshes after 24 hours", async () => {
  const file = { id: "f1", name: "Note", duration: 2000, created_at: "2025-01-10T01:00:00Z" };
  const { port, calls } = mockMcp({
    list_files: { files: [file] },
    get_file: file,
    get_note: { markdown: "Plan" },
    get_transcript: { segments: [{ text: "Hi", speaker: 1 }] },
  });
  const adapter = plaud(port);
  const record = await adapter.read!((await adapter.list!({})).items[0]!);
  expect(record).toMatchObject({ title: "Note", timed: false, duration: 2 });
  expect(calls).toEqual([
    "initialize",
    "notifications/initialized",
    "tools/list",
    "list_files",
    "get_file",
    "get_transcript",
    "get_note",
  ]);
  const api = await plaudDeveloperAudio("token", "f1", async (url, init) => {
    expect(url).toBe("https://platform.plaud.ai/developer/api/open/third-party/files/f1");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer token");
    return Response.json({ id: "f1", presigned_url: "https://cdn.test/audio" });
  });
  expect(api).toMatchObject({ kind: "url", url: "https://cdn.test/audio" });
  let n = 0;
  const audio = await plaudAudio(
    "f1",
    async () => "https://cdn.test/" + ++n,
    () => 20,
  );
  expect(audio).toMatchObject({ expiresAt: 86400020 });
  if (audio.kind === "url") expect(await audio.refresh()).toMatchObject({ url: "https://cdn.test/2" });
  await expect(plaudAudio("-x", async () => "")).rejects.toThrow();
});
test("Essential refuses unannotated tools before making any calls", async () => {
  const { port, calls } = mockMcp({ list: {}, detail: {} });
  await expect(essential(port, { list: "list", detail: "detail" }).list!({})).rejects.toThrow("Unsafe");
  expect(calls).toEqual(["initialize", "notifications/initialized", "tools/list"]);
});
test("Essential uses configured fields and OneMira reads session metadata and labels", async () => {
  const { port } = mockMcp(
    {
      enumerate: { notes: [{ key: "1" }] },
      detail: { key: "1", title: "Note" },
      words: { paragraphs: "First\nSecond" },
    },
    true,
  );
  const a = essential(port, {
    list: "enumerate",
    detail: "detail",
    transcript: "words",
    itemsField: "notes",
    idField: "key",
    transcriptField: "paragraphs",
  });
  expect((await a.read!((await a.list!({})).items[0]!))?.segments).toHaveLength(2);
  const b = oneMira(
    mockMcp({
      mira_sessions: { sessions: [{ session_id: "s" }] },
      mira_session_read: { session_id: "s", summary: "Today", decisions: ["Ship"] },
      mira_segments: { segments: conversation.transcript_segments },
    }).port,
  );
  expect(await b.read!((await b.list!({})).items[0]!)).toMatchObject({
    kind: "sessions",
    speakers: { speaker_0: "Alice" },
    timed: true,
  });
});
test("Streamable HTTP keeps the session, handles split SSE, rejects unlisted tools and wrong IDs", async () => {
  const port = mcpHttp("https://mcp.test/read", "secret", async (_, init) => {
    const h = new Headers(init.headers);
    expect(h.get("authorization")).toBe("Bearer secret");
    const message = init.body ? JSON.parse(String(init.body)) : {};
    if (message.method === "initialize")
      return Response.json(
        { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18" } },
        { headers: { "Mcp-Session-Id": "123" } },
      );
    expect(h.get("Mcp-Session-Id")).toBe("123");
    if (!message.id) return new Response(null, { status: 202 });
    const result =
      message.method === "tools/list"
        ? { tools: [{ name: "read" }, { name: "write" }] }
        : { structuredContent: { title: "声" } };
    const bytes = new TextEncoder().encode(
      "data: " + JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n\n",
    );
    return new Response(
      new ReadableStream({
        start(c) {
          for (const b of bytes) c.enqueue(Uint8Array.of(b));
          c.close();
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  });
  const client = mcp(port, ["read"]);
  expect(await client.call("read", {})).toEqual({ title: "声" });
  await expect(client.call("write", {})).rejects.toThrow();
  await client.close();
  const bad = mcp({ ...port, request: async () => ({ id: 99, jsonrpc: "2.0" }) }, ["read"]);
  await expect(bad.call("read", {})).rejects.toThrow();
  expect(() => mcpHttp("https://127.0.0.1/", "x")).toThrow();
});

test("Omi explicitly requests conversation transcripts and honors a minutes-only selection", async () => {
  const params: string[] = [];
  const adapter = omi("test", async (url) => {
    const u = new URL(url);
    expect(u.pathname).toBe("/v1/dev/user/conversations/call-1");
    const flag = u.searchParams.get("include_transcript");
    params.push(String(flag));
    return Response.json({
      ...conversation,
      transcript_segments: flag === "true" ? conversation.transcript_segments : [],
    });
  });
  const ref = { kind: "conversations", externalId: "call-1" };
  expect((await adapter.read!(ref))?.segments).toHaveLength(1);
  expect((await adapter.read!(ref, { transcript: false }))?.segments).toEqual([]);
  expect(params).toEqual(["true", "false"]);
  expect(() =>
    omiRecording({ ...conversation, started_at: "2025-02-30T00:00:00Z", finished_at: undefined }),
  ).toThrow();
});

test("local OneMira server falls back to a vault index and OKF body with the same identity", async () => {
  const { port } = mockMcp({
    mira_sessions: { action: "show", sessions: ["sessions/daily-1.md"] },
    mira_segments: okfFile,
  });
  const wrapped: McpTransport = {
    ...port,
    async request(request) {
      if ((request.params as Fields).name === "mira_segments")
        return {
          jsonrpc: "2.0",
          id: request.id,
          result: { content: [{ type: "text", text: okfFile }] },
        };
      return port.request(request);
    },
  };
  const server = oneMira(wrapped, parseOkf);
  const ref = (await server.list!({})).items[0]!;
  expect(await server.read!(ref)).toEqual(parseOkf(okfFile));
  await expect(server.read!({ ...ref, externalId: "other" })).rejects.toThrow();
});

test("Pocket requires a recording ID and accepts millisecond event times", () => {
  expect(() => pocketEvent({ ...pocketHook, id: "event", recording: {} })).toThrow();
  expect(pocketEvent({ ...pocketHook, timestamp: 1736470800000 })?.revision).toBe(
    new Date(1736470800000).toISOString(),
  );
});

test("recorder URLs reject ambiguous authority and paths", () => {
  for (const address of [
    "https://@mcp.test",
    "https://mcp.test\\@other.test",
    "https:mcp.test",
    "https://mcp.test/a\nb",
  ]) {
    expect(() => mcpHttp(address, "test")).toThrow();
  }
});
