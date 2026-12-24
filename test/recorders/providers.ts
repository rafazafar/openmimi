import { conversation, pocketHook } from "./fixtures/cloud.ts";

export const sources = JSON.stringify([
  { id: "vault", userId: "everyone", paths: ["onemira-okf"] },
  { id: "omi", userId: "everyone", paths: ["omi-rest", "omi-push"], uid: "dev" },
  { id: "pocket", userId: "everyone", paths: ["pocket-rest", "pocket-push"], audioHosts: ["cdn.test"], uid: "test-user" },
]);
export const credentials = JSON.stringify({
  omi: { OMI_API_KEY: "omi-test", OMI_WEBHOOK_SECRET: "omi-hook" },
  pocket: { POCKET_API_KEY: "pocket-test", POCKET_WEBHOOK_SECRET: "pocket-hook" },
});
export function recorderProvider(request: Request) {
  const url = new URL(request.url), auth = request.headers.get("authorization");
  if (url.host === "api.omi.me" && auth === "Bearer omi-test") {
    if (url.pathname === "/v1/dev/user/conversations") return Response.json(url.searchParams.get("offset") === "0" ? [conversation] : []);
    if (url.pathname === "/v1/dev/user/conversations/call-1") return Response.json(conversation);
  }
  if (url.host === "public.heypocketai.com" && auth === "Bearer pocket-test") {
    if (url.pathname.endsWith("/audio-url")) return Response.json({ success: true, data: { url: "https://cdn.test/signed" } });
    if (url.pathname.endsWith("/audio-id")) return Response.json({ success: true, data: { ...pocketHook.recording, id: "audio-id", transcript: { segments: pocketHook.transcript } } });
  }
  if (url.href === "https://cdn.test/signed" && !auth) return new Response(new Uint8Array([73,68,51,4,0,0,0,0,0,0]), { headers: { "content-type": "audio/mpeg", "content-length": "10" } });
}
