import { conversation, pocketHook } from "./fixtures/cloud.ts";

export const sources = JSON.stringify([
  { id: "vault", userId: "everyone", paths: ["onemira-okf"] },
  { id: "omi", userId: "everyone", paths: ["omi-rest", "omi-push"], uid: "dev" },
  {
    id: "pocket",
    userId: "everyone",
    paths: ["pocket-rest", "pocket-push"],
    audioHosts: ["cdn.test"],
    uid: "test-user",
  },
]);
export const credentials = JSON.stringify({
  omi: { OMI_API_KEY: "omi-test", OMI_WEBHOOK_SECRET: "omi-hook" },
  pocket: { POCKET_API_KEY: "pocket-test", POCKET_WEBHOOK_SECRET: "pocket-hook" },
});
export async function recorderProvider(request: Request) {
  const url = new URL(request.url),
    auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer fail-"))
    return new Response("private error", { status: Number(auth.slice(12)) });
  if (auth === "Bearer malformed") return new Response("{");
  if (["mcp.plaud.ai", "mcp.test"].includes(url.host)) {
    if (auth !== "Bearer discover") return new Response(null, { status: 401 });
    if (request.method === "DELETE") return new Response(null, { status: 204 });
    const { method, id } = (await request.json()) as { method: string; id: number };
    if (method === "notifications/initialized") return new Response(null, { status: 202 });
    if (method !== "initialize" && method !== "tools/list") throw new Error("Unexpected MCP call");
    const tools = [
      "list_files",
      "get_file",
      "get_transcript",
      "get_note",
      "mira_sessions",
      "mira_segments",
      "list",
      "detail",
      "write",
      "unannotated",
    ].map((name) => ({
      name,
      annotations: name === "unannotated" ? undefined : { readOnlyHint: name !== "write" },
    }));
    return Response.json(
      { jsonrpc: "2.0", id, result: method === "initialize" ? { protocolVersion: "2025-06-18" } : { tools } },
      { headers: { "Mcp-Session-Id": "test" } },
    );
  }
  if (url.host === "api.omi.me" && auth === "Bearer omi-test") {
    if (url.pathname === "/v1/dev/user/conversations")
      return Response.json(url.searchParams.get("offset") === "0" ? [conversation] : []);
    if (url.pathname === "/v1/dev/user/conversations/call-1") return Response.json(conversation);
  }
  if (url.host === "public.heypocketai.com" && auth === "Bearer pocket-test") {
    if (url.href === "https://public.heypocketai.com/api/v1/public/recordings?page=1&limit=1")
      return Response.json({ data: [], pagination: { has_more: false } });
    if (url.pathname.endsWith("/audio-url"))
      return Response.json({ success: true, data: { url: "https://cdn.test/signed" } });
    if (url.pathname.endsWith("/audio-id"))
      return Response.json({
        success: true,
        data: { ...pocketHook.recording, id: "audio-id", transcript: { segments: pocketHook.transcript } },
      });
  }
  if (url.href === "https://cdn.test/signed" && !auth)
    return new Response(new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 0]), {
      headers: { "content-type": "audio/mpeg", "content-length": "10" },
    });
  return undefined;
}
