import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { HttpTransport } from "../../shared/recorders/ports";
import { createPlaudMcpClient, PlaudMcpError } from "../../shared/recorders/providers/plaud/client";
import type { User } from "../../worker/auth";
import { plaudOpus } from "../../worker/recorders/plaud-opus";
import {
  listPlaudRecordings,
  preparePlaudImport,
  importPlaudRecording,
} from "../../worker/recorders/plaud-library";
import { enqueue, runJob } from "../../worker/recorders/sync";
import { readJob } from "../../worker/recorders/store";
import { audioKey } from "../../worker/db";
import {
  completePlaudOAuth,
  createPkcePair,
  disconnectPlaudOAuth,
  discoverPlaudOAuth,
  getFreshPlaudAccessToken,
  getOrRegisterPlaudClient,
  plaudDateWindow,
  PlaudReconnectRequiredError,
  pollPlaudConnections,
  startPlaudOAuth,
  syncPlaudOAuthConnection,
} from "../../worker/recorders";
import { maintenance, owned, summary } from "../../worker/recorders/connections";
import { tokenHash, keyring } from "../../worker/recorders/crypto";

const keyMaterial = (v: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(v)));
const K1 = "k1:" + keyMaterial(11);
const K2 = "k2:" + keyMaterial(22);

const testUser: User = {
  id: "everyone",
  email: "owner@example.com",
  name: "Owner",
  picture: null,
  admin: true,
  personal: false,
  settings: {},
};

const minimalWav = (() => {
  const buf = new Uint8Array(44 + 16);
  const view = new DataView(buf.buffer);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, buf.length - 8, true);
  buf.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  buf.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  buf.set([0x64, 0x61, 0x74, 0x61], 36); // data
  view.setUint32(40, 16, true);
  return buf;
})();

const minimalMp3 = new Uint8Array([
  0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00,
]);

function sseResponse(payload: unknown, headers: Record<string, string> = {}) {
  const body = `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream", ...headers },
  });
}

function makePlaudMock(options: {
  useWwwAuthenticateFallback?: boolean;
  useSse?: boolean;
  validAccessTokens?: Set<string>;
  files?: Array<{
    id: string;
    name: string;
    created_at: string;
    duration: number;
    hasTranscript: boolean;
    hasNote: boolean;
    presignedUrl?: string;
    contentType?: string;
    chunked?: boolean;
    audioBytes?: Uint8Array;
    segments?: Array<{ start_time: number; end_time: number; speaker: string; text: string }>;
    note?: string;
  }>;
  onTokenExchange?: (params: URLSearchParams) => Response | null;
  onRegister?: (body: Record<string, unknown>) => Response | null;
}) {
  const validTokens = options.validAccessTokens ?? new Set(["tok-initial"]);
  const stats = {
    registerCalls: 0,
    tokenCalls: 0,
    listFilesArgs: [] as Record<string, unknown>[],
    audioDownloads: 0,
    sessionIdsSeen: [] as string[],
  };
  let activeSessionId = "sess-plaud-1";

  const http: HttpTransport = async (url, init) => {
    const u = new URL(url);

    if (u.pathname === "/.well-known/oauth-protected-resource/mcp") {
      if (options.useWwwAuthenticateFallback) {
        return new Response("Not found", { status: 404 });
      }
      return Response.json({
        resource: "https://mcp.plaud.ai/mcp",
        authorization_servers: ["https://auth.plaud.ai"],
        scopes_supported: ["mcp:read"],
      });
    }
    if (u.pathname === "/.well-known/oauth-protected-resource") {
      if (options.useWwwAuthenticateFallback) return new Response("Not found", { status: 404 });
      return Response.json({
        resource: "https://mcp.plaud.ai/mcp",
        authorization_servers: ["https://auth.plaud.ai"],
      });
    }
    if (u.pathname === "/custom-resource-metadata") {
      return Response.json({
        resource: "https://mcp.plaud.ai/mcp",
        authorization_servers: ["https://auth.plaud.ai"],
      });
    }
    if (u.href === "https://auth.plaud.ai/.well-known/oauth-authorization-server") {
      return Response.json({
        issuer: "https://auth.plaud.ai",
        authorization_endpoint: "https://auth.plaud.ai/authorize",
        token_endpoint: "https://auth.plaud.ai/token",
        registration_endpoint: "https://auth.plaud.ai/register",
        code_challenge_methods_supported: ["S256"],
      });
    }
    if (u.href === "https://auth.plaud.ai/register") {
      stats.registerCalls++;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const custom = options.onRegister?.(body);
      if (custom) return custom;
      return Response.json(
        {
          client_id: `plaud-client-${stats.registerCalls}`,
          client_secret: `plaud-secret-${stats.registerCalls}`,
        },
        { status: 201 },
      );
    }
    if (u.href === "https://auth.plaud.ai/token") {
      stats.tokenCalls++;
      const params = new URLSearchParams(String(init?.body ?? ""));
      const custom = options.onTokenExchange?.(params);
      if (custom) return custom;
      return Response.json({
        access_token: "tok-initial",
        refresh_token: "rt-1",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "mcp:read",
      });
    }

    if (u.origin === "https://cdn.plaud.ai") {
      stats.audioDownloads++;
      const file = options.files?.find((f) => f.presignedUrl === url);
      if (!file?.audioBytes) return new Response("Not found", { status: 404 });
      const headers = new Headers({
        "Content-Type": file.contentType ?? "audio/wav",
      });
      if (!file.chunked) headers.set("Content-Length", String(file.audioBytes.byteLength));
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(file.audioBytes!);
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers });
    }

    if (u.href === "https://mcp.plaud.ai/mcp") {
      const reqHeaders = new Headers(init?.headers);
      const auth = reqHeaders.get("Authorization");
      if (!auth || !auth.startsWith("Bearer ")) {
        return new Response("Unauthorized", {
          status: 401,
          headers: {
            "WWW-Authenticate": 'Bearer resource_metadata="https://mcp.plaud.ai/custom-resource-metadata"',
          },
        });
      }
      const token = auth.slice(7);
      if (!validTokens.has(token)) {
        return new Response("Invalid token", { status: 401 });
      }
      if (init?.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      const rpc = JSON.parse(String(init?.body ?? "{}")) as {
        id?: number;
        method: string;
        params?: Record<string, unknown>;
      };
      const sid = reqHeaders.get("Mcp-Session-Id");
      if (sid) stats.sessionIdsSeen.push(sid);

      const respond = (result: unknown, extraHeaders: Record<string, string> = {}) => {
        const envelope = { jsonrpc: "2.0", id: rpc.id, result };
        return options.useSse
          ? sseResponse(envelope, extraHeaders)
          : Response.json(envelope, { headers: extraHeaders });
      };

      if (rpc.method === "initialize") {
        return respond(
          { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "plaud", version: "1" } },
          { "Mcp-Session-Id": activeSessionId },
        );
      }
      if (rpc.method === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      if (rpc.method === "tools/list") {
        if (sid !== activeSessionId) return new Response("Missing session", { status: 400 });
        return respond({
          tools: [
            {
              name: "get_current_user",
              annotations: { readOnlyHint: true },
              inputSchema: { properties: {} },
            },
            {
              name: "list_files",
              annotations: { readOnlyHint: true },
              inputSchema: {
                properties: {
                  page: { type: "number" },
                  page_size: { type: "number" },
                  date_from: { type: "string" },
                  date_to: { type: "string" },
                  cursor: { type: "string" },
                },
              },
            },
            {
              name: "get_file",
              annotations: { readOnlyHint: true },
              inputSchema: { required: ["file_id"], properties: { file_id: { type: "string" } } },
            },
            {
              name: "get_transcript",
              annotations: { readOnlyHint: true },
              inputSchema: {
                required: ["file_id"],
                properties: { file_id: { type: "string" }, cursor: { type: "string" } },
              },
            },
            {
              name: "get_note",
              annotations: { readOnlyHint: true },
              inputSchema: { required: ["file_id"], properties: { file_id: { type: "string" } } },
            },
          ],
        });
      }
      if (rpc.method === "tools/call") {
        if (sid !== activeSessionId) return new Response("Missing session", { status: 400 });
        const name = rpc.params?.name as string;
        const args = (rpc.params?.arguments ?? {}) as Record<string, unknown>;
        if (name === "get_current_user") {
          return respond({
            structuredContent: { id: "plaud-u-42", email: "rafa@plaud.test", name: "Rafa" },
          });
        }
        if (name === "list_files") {
          stats.listFilesArgs.push(args);
          return respond({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  files: (options.files ?? [])
                    .slice((Number(args.page) - 1) * 20, Number(args.page) * 20)
                    .map((f) => ({
                      id: f.id,
                      name: f.name,
                      created_at: f.created_at,
                      duration: f.duration,
                    })),
                  has_more: Number(args.page) * 20 < (options.files?.length ?? 0),
                }),
              },
            ],
          });
        }
        if (name === "get_file") {
          const file = options.files?.find((f) => f.id === args.file_id);
          if (!file) return new Response("Not found", { status: 404 });
          return respond({
            structuredContent: {
              id: file.id,
              name: file.name,
              created_at: file.created_at,
              duration: file.duration,
              has_transcript: file.hasTranscript,
              has_note: file.hasNote,
              presigned_url: file.presignedUrl,
              content_type: file.contentType,
            },
          });
        }
        if (name === "get_transcript") {
          const file = options.files?.find((f) => f.id === args.file_id);
          return respond({ structuredContent: { segments: file?.segments ?? [] } });
        }
        if (name === "get_note") {
          const file = options.files?.find((f) => f.id === args.file_id);
          return respond({ structuredContent: { markdown: file?.note ?? "" } });
        }
      }
    }
    return new Response(`Unexpected URL: ${url}`, { status: 500 });
  };

  return { http, stats, validTokens };
}

beforeAll(async () => {
  env.ENCRYPTION_KEY = K1;
  env.APP_URL = "https://mimi.test";
  await env.DB.prepare(
    "INSERT OR IGNORE INTO users (id, name, email, settings, role, created_at) VALUES ('everyone', 'Owner', 'owner@example.com', '{}', 'admin', ?)",
  )
    .bind(Date.now())
    .run();
});

afterEach(() => {
  vi.restoreAllMocks();
  env.ENCRYPTION_KEY = K1;
});

test("PKCE S256 pair computes exact SHA-256 base64url challenge", async () => {
  const { verifier, challenge } = await createPkcePair();
  expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const expected = btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  expect(challenge).toBe(expected);
});

test("RFC 9728/8414 discovery supports both .well-known and 401 WWW-Authenticate fallback", async () => {
  const primary = makePlaudMock({});
  const m1 = await discoverPlaudOAuth({ http: primary.http });
  expect(m1.authorizationEndpoint).toBe("https://auth.plaud.ai/authorize");
  expect(m1.tokenEndpoint).toBe("https://auth.plaud.ai/token");
  expect(m1.registrationEndpoint).toBe("https://auth.plaud.ai/register");

  const fallback = makePlaudMock({ useWwwAuthenticateFallback: true });
  const m2 = await discoverPlaudOAuth({ http: fallback.http });
  expect(m2.authorizationServer).toBe("https://auth.plaud.ai");
  expect(m2.tokenEndpoint).toBe("https://auth.plaud.ai/token");
});

test("RFC 7591 DCR caches per origin, encrypts client_secret, and re-registers on invalid_client", async () => {
  await env.DB.prepare("DELETE FROM plaud_oauth_clients").run();
  const origin = "https://dcr-cache.test";
  const mock = makePlaudMock({});
  const meta = await discoverPlaudOAuth({ http: mock.http });

  const first = await getOrRegisterPlaudClient(env, origin, meta, { deps: { http: mock.http } });
  const second = await getOrRegisterPlaudClient(env, origin, meta, { deps: { http: mock.http } });
  expect(mock.stats.registerCalls).toBe(1);
  expect(second.clientId).toBe(first.clientId);
  expect(second.clientSecret).toBe("plaud-secret-1");

  const rawRow = await env.DB.prepare(
    "SELECT client_secret_ciphertext FROM plaud_oauth_clients WHERE origin = ?",
  )
    .bind(origin)
    .first<{ client_secret_ciphertext: string }>();
  expect(rawRow?.client_secret_ciphertext).toBeTruthy();
  expect(rawRow?.client_secret_ciphertext).not.toContain("plaud-secret-1");

  // Trigger invalid_client during callback exchange -> invalidates cache so next start re-registers
  const start = await startPlaudOAuth(
    { ...env, APP_URL: origin },
    testUser,
    origin,
    { label: "Plaud DCR" },
    { http: mock.http },
  );
  const state = new URL(start.authorizeUrl).searchParams.get("state")!;
  const failingMock = makePlaudMock({
    onTokenExchange: () => Response.json({ error: "invalid_client" }, { status: 401 }),
  });
  await expect(
    completePlaudOAuth(
      { ...env, APP_URL: origin },
      testUser,
      origin,
      { code: "bad-client-code", state },
      { http: failingMock.http },
    ),
  ).rejects.toMatchObject({ code: "invalid_client" });

  const third = await getOrRegisterPlaudClient(env, origin, meta, { deps: { http: mock.http } });
  expect(mock.stats.registerCalls).toBe(2);
  expect(third.clientId).toBe("plaud-client-2");
});

test("OAuth start + callback validates PKCE/state, blocks replay, encrypts tokens, and supports key rotation", async () => {
  await env.DB.prepare("DELETE FROM plaud_oauth_clients").run();
  let capturedVerifier = "";
  const mock = makePlaudMock({
    onTokenExchange: (params) => {
      capturedVerifier = params.get("code_verifier") ?? "";
      return null;
    },
  });

  const started = await startPlaudOAuth(
    env,
    testUser,
    "https://mimi.test",
    { label: "My Plaud", autoSync: true, syncOptions: { initialLookbackDays: 14 } },
    { http: mock.http },
  );
  const authUrl = new URL(started.authorizeUrl);
  expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
  const state = authUrl.searchParams.get("state")!;
  const challenge = authUrl.searchParams.get("code_challenge")!;

  const completed = await completePlaudOAuth(
    env,
    testUser,
    "https://mimi.test",
    { code: "auth-code-123", state },
    { http: mock.http },
  );
  expect(completed.reconnected).toBe(false);

  // Verify the code_verifier sent to token endpoint matches the authorize code_challenge
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(capturedVerifier)),
  );
  const derivedChallenge = btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  expect(derivedChallenge).toBe(challenge);

  // Replaying the same state must fail
  await expect(
    completePlaudOAuth(
      env,
      testUser,
      "https://mimi.test",
      { code: "auth-code-123", state },
      { http: mock.http },
    ),
  ).rejects.toMatchObject({ code: "invalid_oauth_state" });

  // Verify encryption at rest + account label + INTEGRATION_ENCRYPTION_KEY fallback
  const stored = await env.DB.prepare(
    "SELECT credentials_ciphertext, credentials_key_id, account_id, account_label, auth_mode, status FROM recorder_connections WHERE id = ?",
  )
    .bind(completed.connectionId)
    .first<{
      credentials_ciphertext: string;
      credentials_key_id: string;
      account_id: string;
      account_label: string;
      auth_mode: string;
      status: string;
    }>();
  expect(stored?.auth_mode).toBe("oauth");
  expect(stored?.status).toBe("active");
  expect(stored?.account_id).toBe("plaud-u-42");
  expect(stored?.account_label).toBe("rafa@plaud.test");
  expect(stored?.credentials_ciphertext).not.toContain("tok-initial");
  expect(stored?.credentials_ciphertext).not.toContain("rt-1");

  // INTEGRATION_ENCRYPTION_KEY fallback works when ENCRYPTION_KEY is unset
  const fallbackRing = await keyring({
    ENCRYPTION_KEY: undefined,
    INTEGRATION_ENCRYPTION_KEY: keyMaterial(11),
  });
  expect(fallbackRing.active).toBe("k1");

  // maintenance() rotates OAuth token ciphertext from k1 -> k2 seamlessly
  const rotatedEnv = { ...env, ENCRYPTION_KEY: `${K2},${K1}` };
  const counts = await maintenance(rotatedEnv);
  expect(counts.rewrapped).toBeGreaterThanOrEqual(1);
  const afterRotate = await env.DB.prepare("SELECT credentials_key_id FROM recorder_connections WHERE id = ?")
    .bind(completed.connectionId)
    .first<{ credentials_key_id: string }>();
  expect(afterRotate?.credentials_key_id).toBe("k2");
  const tokenAfterRotate = await getFreshPlaudAccessToken(rotatedEnv, completed.connectionId, testUser.id, {
    deps: { http: mock.http },
  });
  expect(tokenAfterRotate).toBe("tok-initial");
});

test("PlaudTokenLock Durable Object serializes concurrent token refreshes and handles invalid_grant", async () => {
  await env.DB.prepare("DELETE FROM plaud_oauth_clients").run();
  let currentRefreshToken = "rt-single-use-1";
  let upstreamRefreshCount = 0;

  const mock = makePlaudMock({
    validAccessTokens: new Set(["tok-expiring-soon", "tok-rotated-fresh"]),
    onTokenExchange: (params) => {
      if (params.get("grant_type") === "authorization_code") {
        return Response.json({
          access_token: "tok-expiring-soon",
          refresh_token: "rt-single-use-1",
          token_type: "Bearer",
          expires_in: 60, // within the 5-minute refresh margin!
        });
      }
      if (params.get("grant_type") === "refresh_token") {
        upstreamRefreshCount++;
        const offered = params.get("refresh_token");
        if (offered !== currentRefreshToken) {
          return Response.json(
            { error: "invalid_grant", error_description: "Refresh token reused" },
            { status: 400 },
          );
        }
        currentRefreshToken = "rt-single-use-2";
        return Response.json({
          access_token: "tok-rotated-fresh",
          refresh_token: "rt-single-use-2",
          token_type: "Bearer",
          expires_in: 3600,
        });
      }
      return null;
    },
  });

  const started = await startPlaudOAuth(
    env,
    testUser,
    "https://mimi.test",
    { label: "Lock Test" },
    { http: mock.http },
  );
  const state = new URL(started.authorizeUrl).searchParams.get("state")!;
  const { connectionId } = await completePlaudOAuth(
    env,
    testUser,
    "https://mimi.test",
    { code: "code-lock", state },
    { http: mock.http },
  );

  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
    mock.http(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, init ?? {}),
  );

  const [t1, t2, t3] = await Promise.all([
    getFreshPlaudAccessToken(env, connectionId, testUser.id),
    getFreshPlaudAccessToken(env, connectionId, testUser.id),
    getFreshPlaudAccessToken(env, connectionId, testUser.id),
  ]);
  expect(t1).toBe("tok-rotated-fresh");
  expect(t2).toBe("tok-rotated-fresh");
  expect(t3).toBe("tok-rotated-fresh");
  expect(upstreamRefreshCount).toBe(1);

  currentRefreshToken = "revoked-elsewhere";
  await expect(
    getFreshPlaudAccessToken(env, connectionId, testUser.id, { force: true }),
  ).rejects.toBeInstanceOf(PlaudReconnectRequiredError);

  const row = await owned(env, connectionId, testUser.id);
  expect(row.status).toBe("needs_reconnect");
  expect(row.last_error).toBe("invalid_grant");
});

test("Streamable HTTP Plaud MCP client parses SSE, propagates Mcp-Session-Id, retries 401 once, and classifies 429", async () => {
  const validTokens = new Set(["tok-fresh"]);
  const mock = makePlaudMock({
    useSse: true,
    validAccessTokens: validTokens,
    files: [
      {
        id: "f-sse-1",
        name: "SSE Recording",
        created_at: "2026-12-28T10:00:00Z",
        duration: 12000,
        hasTranscript: false,
        hasNote: false,
        presignedUrl: "https://cdn.plaud.ai/f-sse-1.wav?sig=secret",
      },
    ],
  });

  let refreshCount = 0;
  let token = "tok-expired";
  const client = createPlaudMcpClient({
    http: mock.http,
    getAccessToken: async () => token,
    refreshAccessToken: async () => {
      refreshCount++;
      token = "tok-fresh";
      return token;
    },
  });

  try {
    const listed = await client.listFiles({ dateFrom: "2026-12-20", dateTo: "2026-12-29" });
    expect(refreshCount).toBe(1);
    expect(listed.files).toHaveLength(1);
    expect(listed.files[0]?.id).toBe("f-sse-1");
    expect(mock.stats.sessionIdsSeen).toContain("sess-plaud-1");

    const detail = await client.getFile("f-sse-1");
    expect(detail.presignedAudioUrl).toBe("https://cdn.plaud.ai/f-sse-1.wav?sig=secret");
    expect(detail.hasTranscript).toBe(false);
  } finally {
    await client.close();
  }

  const rateLimitedClient = createPlaudMcpClient({
    http: async () => new Response("Too Many Requests", { status: 429, headers: { "Retry-After": "45" } }),
    getAccessToken: async () => "tok-fresh",
  });
  await expect(rateLimitedClient.listFiles()).rejects.toSatisfy((error: unknown) => {
    return error instanceof PlaudMcpError && error.kind === "rate_limited" && error.retryAfter === 45000;
  });
});

test("Plaud sync uses UTC 24h-overlap window, streams presigned audio to R2, transcribes audio-only files, dedupes re-syncs, and preserves recordings on disconnect", async () => {
  const now = Date.UTC(2026, 11, 28, 12, 0, 0);
  expect(plaudDateWindow(null, { initialLookbackDays: 30, preferOpenMimiTranscription: false }, now)).toEqual(
    {
      dateFrom: "2026-11-28",
      dateTo: "2026-12-29",
    },
  );
  const lastSync = Date.UTC(2026, 11, 27, 23, 30, 0);
  expect(
    plaudDateWindow(lastSync, { initialLookbackDays: 30, preferOpenMimiTranscription: false }, now),
  ).toEqual({
    dateFrom: "2026-12-26",
    dateTo: "2026-12-29",
  });

  const mock = makePlaudMock({
    useSse: true,
    files: [
      {
        id: "plaud-audio-only",
        name: "Untranscribed Standup",
        created_at: "2026-12-28T09:00:00Z",
        duration: 45000,
        hasTranscript: false,
        hasNote: false,
        presignedUrl: "https://cdn.plaud.ai/audio-only.wav?X-Amz-Signature=ephemeral1",
        contentType: "audio/wav",
        chunked: true, // exercise missing Content-Length streaming path!
        audioBytes: minimalWav,
      },
      {
        id: "plaud-with-transcript",
        name: "Weekly Sync",
        created_at: "2026-12-28T10:30:00Z",
        duration: 60000,
        hasTranscript: true,
        hasNote: true,
        presignedUrl: "https://cdn.plaud.ai/weekly.mp3?X-Amz-Signature=ephemeral2",
        contentType: "audio/mpeg",
        audioBytes: minimalMp3,
        segments: [{ start_time: 0, end_time: 3500, speaker: "Alice", text: "Ship native Plaud OAuth." }],
        note: "## Summary\n- Native Plaud OAuth launched.",
      },
    ],
  });

  const started = await startPlaudOAuth(
    env,
    testUser,
    "https://mimi.test",
    { label: "Auto Plaud" },
    { http: mock.http },
  );
  const state = new URL(started.authorizeUrl).searchParams.get("state")!;
  const { connectionId } = await completePlaudOAuth(
    env,
    testUser,
    "https://mimi.test",
    { code: "code-sync", state },
    { http: mock.http },
  );

  const firstRun = await syncPlaudOAuthConnection(env, connectionId, testUser.id, "job-sync-1", {
    http: mock.http,
    now: () => now,
  });
  expect(firstRun.imported).toBe(2);
  expect(firstRun.existing).toBe(0);
  expect(firstRun.failed).toBe(0);
  expect(mock.stats.audioDownloads).toBe(2);

  const rows = (
    await env.DB.prepare(
      `SELECT m.id, m.title, m.status, m.run_id, m.size, m.source_url, m.summary
       FROM meetings m
       JOIN recorder_items r ON r.meeting_id = m.id
       WHERE r.source_id = ?
       ORDER BY m.title`,
    )
      .bind(connectionId)
      .all<{
        id: string;
        title: string;
        status: string;
        run_id: string | null;
        size: number;
        source_url: string | null;
        summary: string | null;
      }>()
  ).results;
  expect(rows).toHaveLength(2);

  const audioOnly = rows.find((r) => r.title === "Untranscribed Standup")!;
  const withText = rows.find((r) => r.title === "Weekly Sync")!;

  expect(audioOnly.source_url).toBeNull();
  expect(audioOnly.size).toBe(minimalWav.byteLength);
  expect(audioOnly.status).not.toBe("uploading");
  expect(audioOnly.run_id).toBeTruthy();
  const r2Wav = await env.FILES.head(audioKey(audioOnly.id));
  expect(r2Wav?.size).toBe(minimalWav.byteLength);

  expect(withText.source_url).toBeNull();
  expect(withText.status).toBe("ready");
  expect(withText.summary).toContain("Native Plaud OAuth launched");
  const r2Mp3 = await env.FILES.head(audioKey(withText.id));
  expect(r2Mp3?.size).toBe(minimalMp3.byteLength);

  const secondRun = await syncPlaudOAuthConnection(env, connectionId, testUser.id, "job-sync-2", {
    http: mock.http,
    now: () => now + 15 * 60 * 1000,
  });
  expect(secondRun.imported).toBe(0);
  expect(secondRun.existing).toBe(2);
  expect(secondRun.failed).toBe(0);
  expect(mock.stats.audioDownloads).toBe(2);
  expect(mock.stats.listFilesArgs[1]?.date_from).toBe("2026-12-27");

  const queued = await pollPlaudConnections(env, now + 45 * 60 * 1000);
  expect(queued.queued).toBeGreaterThanOrEqual(1);

  const connSummary = summary(env, await owned(env, connectionId, testUser.id));
  expect(connSummary.authMode).toBe("oauth");
  expect(connSummary.audio).toBe(true);
  expect(connSummary.lastSyncSummary?.existing).toBe(2);

  await disconnectPlaudOAuth(env, testUser, connectionId);
  const afterDisconnect = await env.DB.prepare("SELECT id FROM recorder_connections WHERE id = ?")
    .bind(connectionId)
    .first();
  expect(afterDisconnect).toBeNull();
  const preservedMeetings = await env.DB.prepare("SELECT id FROM meetings WHERE id IN (?, ?)")
    .bind(audioOnly.id, withText.id)
    .all();
  expect(preservedMeetings.results).toHaveLength(2);
  expect((await env.FILES.head(audioKey(audioOnly.id)))?.size).toBe(minimalWav.byteLength);
});

async function signIn() {
  const loginRes = await exports.default.fetch(
    new Request("https://mimi.test/api/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-requested-with": "test" },
      body: JSON.stringify({ password: "correct horse" }),
    }),
  );
  return loginRes.headers.get("set-cookie")!.split(";")[0]!;
}

test("HTTP /api/integrations/plaud routes start OAuth, handle callback errors, and enforce CSRF", async () => {
  const cookie = await signIn();
  const noCsrf = await exports.default.fetch(
    new Request("https://mimi.test/api/integrations/plaud/start", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    }),
  );
  expect(noCsrf.status).toBe(400);

  const callback = await exports.default.fetch(
    new Request("https://mimi.test/api/integrations/plaud/callback?code=private-value"),
  );
  expect(callback.status).toBe(200);
  expect(callback.headers.get("cache-control")).toContain("no-store");
  expect(await callback.text()).not.toContain("private-value");
  const finish = (session: string) =>
    exports.default.fetch(
      new Request("https://mimi.test/api/integrations/plaud/finish", {
        method: "POST",
        headers: { cookie: session, "content-type": "application/json", "x-requested-with": "test" },
        body: JSON.stringify({ state: "example", error: "access_denied" }),
      }),
    );
  expect((await finish("")).status).toBe(401);
  expect(await (await finish(cookie)).json()).toMatchObject({ reason: "invalid_oauth_state" });
  expect(
    await (await finish(cookie + "; plaud_return=" + (await tokenHash("example")))).json(),
  ).toMatchObject({ reason: "oauth_denied" });
});

async function manualAccount(autoSync = true) {
  const files = Array.from({ length: 21 }, (_, i) => ({
    id: "manual-" + i,
    name: "Weekly review " + i,
    created_at: "2025-04-28T13:00:00Z",
    duration: 60000,
    hasTranscript: false,
    hasNote: i === 1,
    note: "## Decisions\n- Proceed with the pilot.",
    presignedUrl: i === 1 ? "https://cdn.plaud.ai/private.mp3?sig=secret" : undefined,
    contentType: "audio/mpeg",
    audioBytes: minimalMp3,
  }));
  const mock = makePlaudMock({ files });
  const deps = { http: mock.http };
  await env.DB.prepare(
    "INSERT OR IGNORE INTO folders(id,name,created_at) VALUES ('inbox','Inbox',0),('work','Work',0)",
  ).run();
  const started = await startPlaudOAuth(
    env,
    testUser,
    "https://mimi.test",
    { folderId: "inbox", autoSync },
    deps,
  );
  const state = new URL(started.authorizeUrl).searchParams.get("state")!;
  const { connectionId: id } = await completePlaudOAuth(
    env,
    testUser,
    "https://mimi.test",
    { code: "code-sync", state },
    deps,
  );
  const row = () => owned(env, id, testUser.id);
  const { revision } = await row();
  const browse = (page = 1) => listPlaudRecordings(env, testUser, id, { revision, page }, deps);
  const prepare = (folderId: string | null, fileId = "manual-1") =>
    preparePlaudImport(env, testUser, id, { revision, fileId, folderId });
  return { id, mock, deps, row, revision, browse, prepare };
}

test("Plaud browsing requires a session, protects metadata and keeps an expired Plaud login separate", async () => {
  const { id, revision, mock, row } = await manualAccount();
  const cookie = await signIn();
  const post = (action: string, body: object, session = cookie, csrf = true) =>
    exports.default.fetch(
      new Request("https://mimi.test/api/integrations/plaud/" + id + "/" + action, {
        method: "POST",
        headers: {
          cookie: session,
          "content-type": "application/json",
          ...(csrf ? { "x-requested-with": "test" } : {}),
        },
        body: JSON.stringify({ revision, ...body }),
      }),
    );
  expect((await post("recordings", { page: 1 }, "")).status).toBe(401);
  expect((await post("import", { fileId: "manual-1", folderId: null }, cookie, false)).status).toBe(400);
  expect((await post("import", { fileId: "manual-1", folderId: "missing" })).status).toBe(403);
  expect((await post("recordings", { page: 0 })).status).toBe(400);
  vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => mock.http(String(url), init ?? {}));
  const list = await post("recordings", { page: 1 });
  expect(list.status).toBe(200);
  expect(list.headers.get("Cache-Control")).toContain("no-store");
  expect(await list.json()).toMatchObject({ next: { page: 2 } });
  expect(mock.stats.audioDownloads).toBe(0);
  const tokens = mock.stats.tokenCalls;
  mock.validTokens.clear();
  const expired = await post("recordings", { page: 1 });
  expect(expired.status).toBe(409);
  expect(await expired.json()).toMatchObject({ code: "invalid_grant" });
  expect(mock.stats.tokenCalls).toBe(tokens + 1);
  expect(await row()).toMatchObject({ status: "needs_reconnect", auto_sync: 1, last_error: "invalid_grant" });
  expect((await post("import", { fileId: "manual-1", folderId: null })).status).toBe(409);
  expect(mock.stats.tokenCalls).toBe(tokens + 1);
});

test("the Plaud library pages through metadata only and imports exactly one file without advancing sync", async () => {
  const { id, mock, row, browse, prepare, deps } = await manualAccount();
  await env.DB.prepare(
    "UPDATE recorder_connections SET last_sync_at=123, plaud_progress=?,last_sync_summary=? WHERE id=?",
  )
    .bind(
      JSON.stringify({ page: 2, startedAt: 456, dateFrom: "2026-01-02", dateTo: "2026-02-02" }),
      JSON.stringify({ imported: 5, existing: 0, skipped: 1, failed: 0, at: 456 }),
      id,
    )
    .run();
  const before = await row();
  const first = await browse();
  expect(first.items).toHaveLength(20);
  expect(first.next).toEqual({ page: 2 });
  expect(first.items[1]).toMatchObject({ id: "manual-1", name: "Weekly review 1", durationSeconds: 60 });
  expect(JSON.stringify(first)).not.toMatch(/sig=|tok-initial|private\.mp3/);
  const last = await browse(2);
  expect(last.items.map((f) => f.id)).toEqual(["manual-20"]);
  expect(last.next).toBeUndefined();
  expect(mock.stats.listFilesArgs[0]).toEqual({ page: 1, page_size: 20 });
  expect(mock.stats.audioDownloads).toBe(0);

  const { source, selection } = await prepare("work");
  const runner = { ...env, RECORDER_SYNC: { create: async () => ({}) } } as unknown as Env;
  const job = await enqueue(runner, source, { operation: "plaud_import", selection });
  await expect(enqueue(runner, source, { operation: "plaud_sync" })).rejects.toMatchObject({ status: 409 });
  await expect(enqueue(runner, source, { operation: "plaud_import", selection })).rejects.toMatchObject({
    status: 409,
  });
  vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => mock.http(String(url), init ?? {}));
  await runJob(env, job!);
  const report = await readJob(env.DB, testUser, job!);
  expect(report).toMatchObject({
    state: "done",
    result: { items: [{ status: "created", folderId: "work" }] },
  });
  const meeting = report!.result!.items![0]!.id!;
  expect(
    await env.DB.prepare("SELECT folder_id,title FROM meetings WHERE id=?").bind(meeting).first(),
  ).toEqual({ folder_id: "work", title: "Weekly review 1" });
  expect(
    await env.DB.prepare("SELECT COUNT(*) AS n FROM recorder_items WHERE source_id=?").bind(id).first("n"),
  ).toBe(1);
  expect(await row()).toEqual(before);
  expect(mock.stats.audioDownloads).toBe(1);
  await env.DB.prepare("UPDATE meetings SET folder_id=NULL,title='Renamed' WHERE id=?").bind(meeting).run();
  expect((await browse()).items[1]?.meeting).toEqual({ id: meeting, folderId: null });
  const duplicate = await importPlaudRecording(env, source, "repeat", selection, deps);
  expect(duplicate).toEqual({ status: "existing", id: meeting });
  expect(mock.stats.audioDownloads).toBe(1);
  await env.DB.prepare("UPDATE meetings SET deleted_at=123 WHERE id=?").bind(meeting).run();
  expect((await browse()).items[1]?.meeting).toMatchObject({ id: meeting, inTrash: true });
  expect((await readJob(env.DB, testUser, job!))?.result?.items?.[0]?.id).toBeUndefined();
  await env.DB.prepare("DELETE FROM meetings WHERE id=?").bind(meeting).run();
  expect((await browse()).items[1]?.meeting).toBeUndefined();
  expect(
    (await importPlaudRecording(env, source, "bring-back", { ...selection, folderId: null }, deps)).status,
  ).toBe("created");
  expect(await row()).toEqual(before);
});

test("a scheduled Plaud import wins a race without moving the existing meeting or downloading twice", async () => {
  const { id, deps, prepare, browse, mock, row } = await manualAccount();
  const { source, selection } = await prepare("work");
  const runner = { ...env, RECORDER_SYNC: { create: async () => ({}) } } as unknown as Env;
  const job = await enqueue(runner, source, { operation: "plaud_sync" });
  await expect(enqueue(runner, source, { operation: "plaud_import", selection })).rejects.toMatchObject({
    status: 409,
  });
  vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => mock.http(String(url), init ?? {}));
  await runJob(env, job!);
  const afterSync = await row();
  expect(afterSync.last_sync_at).toBeTruthy();
  const result = await importPlaudRecording(env, source, "race", selection, deps);
  expect(result.status).toBe("existing");
  expect((await browse()).items[1]?.meeting).toEqual({ id: result.id, folderId: "inbox" });
  expect(mock.stats.audioDownloads).toBe(1);
  expect(await row()).toEqual(afterSync);
  expect(afterSync.id).toBe(id);
});

test("Plaud manual selection requires a current account and a writable project even if auto-sync is off", async () => {
  const { id, deps, row, revision, mock, prepare, browse } = await manualAccount(false);
  expect((await row()).auto_sync).toBe(0);
  await expect(prepare("missing")).rejects.toMatchObject({ status: 403 });
  await expect(prepare(null, "../bad")).rejects.toThrow();
  await expect(preparePlaudImport(env, testUser, id, { revision, fileId: "manual-1" })).rejects.toThrow();
  await expect(
    listPlaudRecordings(env, testUser, id, { revision: revision + 1, page: 1 }, deps),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    listPlaudRecordings(env, { ...testUser, id: "another-user" }, id, { revision, page: 1 }, deps),
  ).rejects.toMatchObject({ status: 404 });
  await expect(browse(0)).rejects.toThrow();
  expect(mock.stats.listFilesArgs).toEqual([]);
  const { source, selection } = await prepare("work");
  await env.DB.prepare("DELETE FROM folders WHERE id='work'").run();
  await expect(importPlaudRecording(env, source, "revoked", selection, deps)).rejects.toMatchObject({
    status: 403,
  });
  expect(mock.stats.audioDownloads).toBe(0);
  const result = await importPlaudRecording(
    env,
    source,
    "unassigned",
    { ...selection, folderId: null },
    deps,
  );
  expect((await browse()).items[1]?.meeting).toEqual({ id: result.id, folderId: null });
  expect(await row()).toMatchObject({ auto_sync: 0, folder_id: "inbox", last_sync_at: null });
  await env.DB.prepare("UPDATE recorder_connections SET ingest_revision=ingest_revision+1 WHERE id=?")
    .bind(id)
    .run();
  await expect(importPlaudRecording(env, source, "stale", selection, deps)).rejects.toMatchObject({
    code: "configuration_changed",
  });
});

test("Plaud resumes a large import and resets progress when the account changes", async () => {
  const mock = makePlaudMock({
    files: Array.from({ length: 201 }, (_, i) => ({
      id: "file-" + i,
      name: "File",
      created_at: "2026-12-28T10:30:00Z",
      duration: 5000,
      hasTranscript: false,
      hasNote: false,
    })),
  });
  const deps = { http: mock.http };
  const connect = async (connectionId?: string) => {
    const started = await startPlaudOAuth(env, testUser, "https://mimi.test", { connectionId }, deps);
    const state = new URL(started.authorizeUrl).searchParams.get("state")!;
    return completePlaudOAuth(env, testUser, "https://mimi.test", { code: "code-sync", state }, deps);
  };
  const { connectionId } = await connect();
  await syncPlaudOAuthConnection(env, connectionId, testUser.id, "job-1", deps);
  expect((await owned(env, connectionId, testUser.id)).plaud_progress).toBeTruthy();
  await syncPlaudOAuthConnection(env, connectionId, testUser.id, "job-2", deps);
  expect(mock.stats.listFilesArgs.map((a) => a.page)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const row = await owned(env, connectionId, testUser.id);
  expect(row.plaud_progress).toBeNull();
  expect(row.last_sync_at).toBeTruthy();
  await connect(connectionId);
  expect((await owned(env, connectionId, testUser.id)).last_sync_at).toBe(row.last_sync_at);
  await env.DB.prepare("UPDATE recorder_connections SET account_id='other', plaud_progress='{}' WHERE id=?")
    .bind(connectionId)
    .run();
  await connect(connectionId);
  expect(await owned(env, connectionId, testUser.id)).toMatchObject({
    last_sync_at: null,
    last_sync_summary: null,
    plaud_progress: null,
  });
});

test("Plaud NotePin S imports raw mono Opus as playable Ogg with the stored size", async () => {
  const audioBytes = new Uint8Array(67360);
  for (let i = 0; i < audioBytes.length; i += 80) audioBytes[i] = 0xb8;
  const { http } = makePlaudMock({
    files: [
      {
        id: "notepin-raw",
        name: "NotePin S",
        created_at: "2026-12-28T09:00:00Z",
        duration: 16840,
        hasTranscript: false,
        hasNote: false,
        presignedUrl: "https://cdn.plaud.ai/raw",
        contentType: "audio/opus",
        audioBytes,
      },
    ],
  });
  const origin = "https://mimi.test";
  const started = await startPlaudOAuth(env, testUser, origin, { label: "Pin" }, { http });
  const state = new URL(started.authorizeUrl).searchParams.get("state")!;
  const { connectionId } = await completePlaudOAuth(env, testUser, origin, { code: "pin", state }, { http });
  const result = await syncPlaudOAuthConnection(env, connectionId, testUser.id, "pin-job", { http });
  expect(result).toMatchObject({ imported: 1, failed: 0 });
  const row = await env.DB.prepare(
    "SELECT m.id,m.size,m.filename,m.run_id FROM meetings m JOIN recorder_items r ON r.meeting_id=m.id WHERE r.source_id=?",
  )
    .bind(connectionId)
    .first<{ id: string; size: number; filename: string; run_id: string }>();
  expect(row?.filename).toBe("recording.ogg");
  expect(row?.run_id).toBeTruthy();
  const stored = await env.FILES.get(audioKey(row!.id));
  expect(stored?.size).toBe(row?.size);
  const data = new Uint8Array(await stored!.arrayBuffer());
  expect(new TextDecoder().decode(data.slice(0, 4))).toBe("OggS");
  expect(new TextDecoder().decode(data.slice(28, 36))).toBe("OpusHead");
  expect(data.slice(-80)).toEqual(audioBytes.slice(-80));
});

test("Plaud preserves Ogg and handles packet boundaries across network chunks", async () => {
  function split(bytes: Uint8Array) {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 2));
        controller.enqueue(bytes.slice(2, 83));
        controller.enqueue(bytes.slice(83));
        controller.close();
      },
    });
  }
  const raw = new Uint8Array(160);
  raw[0] = raw[80] = 0xb8;
  raw[79] = 42;
  const convert = (bytes: Uint8Array, duration = 0.04, expected?: number) =>
    new Response(plaudOpus(split(bytes), duration, expected)).arrayBuffer();
  const ogg = new Uint8Array(await convert(raw));
  expect(ogg.slice(-188, -108)).toEqual(raw.slice(0, 80));
  expect(ogg.slice(-80)).toEqual(raw.slice(80));
  expect(new Uint8Array(await convert(ogg))).toEqual(ogg);
  await expect(convert(raw.slice(0, 159))).rejects.toThrow();
  await expect(convert(raw, 0.04, 240)).rejects.toThrow();
  await expect(convert(raw, 2)).rejects.toThrow();
  raw[80] = 0;
  await expect(convert(raw)).rejects.toThrow();
});
