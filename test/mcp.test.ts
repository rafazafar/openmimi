import { env } from "cloudflare:workers";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test } from "vitest";
import app from "../worker/index";
import { access } from "./people";

const url = "https://mimi.test/mcp";
async function setup() {
  const login = await app.request(
    "https://mimi.test/api/login",
    {
      method: "POST",
      headers: { "x-requested-with": "test" },
      body: JSON.stringify({ password: env.APP_PASSWORD }),
    },
    env,
  );
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const manage = (method: string) =>
    app.request(
      "https://mimi.test/api/assistant-key",
      { method, headers: { cookie, "x-requested-with": "test" } },
      env,
    );
  expect(await (await manage("GET")).json()).toEqual({ enabled: false });
  const created = await manage("POST");
  expect(created.headers.get("cache-control")).toContain("no-store");
  const { key } = await created.json<{ key: string }>();
  expect(await (await manage("GET")).json()).toEqual({ enabled: true });
  return { manage, cookie, authorization: "Bearer " + key };
}
test("only the read-only key opens MCP and only a shared session can manage it", async () => {
  const { manage, cookie, authorization } = await setup();
  expect((await manage("POST")).status).toBe(409);
  for (const headers of [
    { cookie },
    { authorization: authorization + "x" },
    { authorization: "Bearer " + crypto.randomUUID() },
  ] as Record<string, string>[]) {
    expect((await app.request(url, { headers }, env)).status).toBe(401);
  }
  expect(
    (await app.request(url, { headers: { authorization, origin: "https://other.test" } }, env)).status,
  ).toBe(403);
  expect((await app.request(url, { headers: { authorization } }, access)).status).toBe(403);
  for (const path of ["meetings", "assistant-key"])
    expect(
      (await app.request("https://mimi.test/api/" + path, { headers: { authorization } }, env)).status,
    ).toBe(401);
  expect((await manage("DELETE")).status).toBe(204);
  expect((await app.request(url, { headers: { authorization } }, env)).status).toBe(401);
});

test.each(["legacy", "modern"] as const)(
  "official MCP client (%s) reads only visible records and stops after revocation",
  async (mode) => {
    const { manage, authorization } = await setup();
    await env.DB.batch([env.DB.prepare("DELETE FROM events"), env.DB.prepare("DELETE FROM meetings")]);
    const insert = env.DB.prepare(
      "INSERT INTO meetings(id,filename,language,status,content_type,size,created_at,everyone,deleted_at,summary) VALUES (?, 'talk.mp3','ja','ready','audio/mpeg',10,?, ?,?,?)",
    );
    const summary = JSON.stringify({
      title: "予定",
      sections: [{ heading: "Decisions", blocks: [{ kind: "bullet", text: "Go", segment: 0 }] }],
    });
    const transcript = "東京" + "🌸".repeat(20001);
    await env.DB.batch([
      insert.bind("visible", Date.UTC(2026, 11, 1), 2, null, summary),
      insert.bind("hidden", Date.UTC(2026, 11, 1), 0, null, summary),
      insert.bind("deleted", Date.UTC(2026, 11, 1), 2, 1, summary),
      env.DB.prepare("INSERT INTO segments VALUES ('visible',0,'s',2,5,?),('visible',1,'s',5,6,'end')").bind(
        transcript,
      ),
    ]);
    const client = new Client(
      { name: "test", version: "1" },
      { versionNegotiation: { mode: mode === "modern" ? { pin: "2026-07-28" } : "legacy" } },
    );
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization } },
      fetch: async (input, init) => app.request(new Request(input, init), {}, env),
    });
    await client.connect(transport);
    try {
      expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
        "get_meeting",
        "get_transcript",
        "search_meetings",
      ]);
      const call = async (name: string, args: Record<string, unknown>) =>
        client.callTool({ name, arguments: args });
      const read = async (name: string, args: Record<string, unknown>) => {
        const r = await call(name, args);
        expect(r.isError).toBeFalsy();
        return JSON.parse((r.content[0] as { text: string }).text);
      };
      expect((await read("search_meetings", {})).meetings).toHaveLength(1);
      expect((await read("search_meetings", { query: "東京", from: "2026-12-01" })).meetings[0].link).toBe(
        "https://mimi.test/m/visible",
      );
      expect((await read("search_meetings", { before: "2026-12-01" })).meetings).toEqual([]);
      for (const id of ["hidden", "deleted"])
        for (const tool of ["get_meeting", "get_transcript"])
          expect((await call(tool, { id })).isError).toBe(true);
      expect((await read("get_meeting", { id: "visible" })).minutes.sections[0].blocks[0].start).toBe(2);
      const first = await read("get_transcript", { id: "visible" });
      const last = await read("get_transcript", { id: "visible", cursor: first.next });
      expect(first.lines[0].text + last.lines[0].text).toBe(transcript);
      expect(last.lines[1].text).toBe("end");
      expect(last.next).toBeNull();
      expect(
        await env.DB.prepare(
          "SELECT count(*) FROM events WHERE action='export' AND target_id='visible'",
        ).first("count(*)"),
      ).toBe(1);
      await env.DB.prepare("UPDATE meetings SET everyone=0 WHERE id='visible'").run();
      expect((await call("get_meeting", { id: "visible" })).isError).toBe(true);
      await manage("DELETE");
      await expect(client.listTools()).rejects.toThrow();
    } finally {
      await client.close();
    }
  },
);
