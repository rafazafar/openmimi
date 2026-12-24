import { uploadRecording } from "../shared/recorders/bridge";
import { https } from "../shared/recorders/http";
import { check, list, object } from "../shared/recorders/normalize";
import type { HttpTransport } from "../shared/recorders/ports";
import type { NormalizedRecording } from "../shared/recorders/types";

type Auth =
  | { mode: "cookie"; cookie: string; userId: string }
  | { mode: "token"; token: string; source: string; accessId?: string; accessSecret?: string };

export function authentication(source: string, env: NodeJS.ProcessEnv): Auth {
  const {
    OPENMIMI_COOKIE: cookie,
    OPENMIMI_USER: userId,
    OPENMIMI_BRIDGE_TOKEN: token,
    CF_ACCESS_CLIENT_ID: accessId,
    CF_ACCESS_CLIENT_SECRET: accessSecret,
  } = env;
  if (token !== undefined) {
    check(cookie === undefined && userId === undefined);
    return { mode: "token", token, source, accessId, accessSecret };
  }
  check(cookie && userId && accessId === undefined && accessSecret === undefined);
  return { mode: "cookie", cookie, userId };
}

export async function client(origin: string, auth: Auth, http: HttpTransport = fetch) {
  const url = new URL(https(origin));
  check(url.pathname === "/" && !url.search, "Expected the OpenMimi origin.");
  const site = url.origin,
    headers: Record<string, string> = {};
  if (auth.mode === "cookie") headers.cookie = auth.cookie;
  else {
    check(/^omb_[\w-]{43}$/.test(auth.token) && /^rc_[a-f0-9]{64}$/.test(auth.source));
    headers["X-Recorder-Bridge-Token"] = auth.token;
    if (auth.accessId !== undefined || auth.accessSecret !== undefined) {
      check(auth.accessId && auth.accessSecret);
      headers["CF-Access-Client-Id"] = auth.accessId;
      headers["CF-Access-Client-Secret"] = auth.accessSecret;
    }
  }
  async function send(path: string, method: string, data?: object, claim?: string) {
    const raw = data instanceof Blob,
      body = raw ? data : JSON.stringify(data);
    for (let i = 0; ; i++) {
      const response = await http(site + "/api" + path, {
        method,
        redirect: "error",
        body,
        signal: AbortSignal.timeout(90000),
        headers: {
          ...headers,
          "X-Requested-With": "openmimi-bridge",
          ...(!raw ? { "Content-Type": "application/json" } : {}),
          ...(claim ? { "X-Recorder-Claim": claim } : {}),
        },
      }).catch(() => null);
      if (response?.ok) return response;
      await response?.body?.cancel();
      if (i === 2 || (response && response.status < 500 && response.status !== 429))
        throw new Error("OpenMimi request failed.");
      await new Promise((done) => setTimeout(done, 500 * 2 ** i));
    }
  }
  const destinations = new Map<string, string | null>();
  if (auth.mode === "cookie") {
    const session = object(await (await send("/session", "GET")).json());
    check(
      session.signedIn === true && object(session.me).id === auth.userId,
      "Check the OpenMimi session and principal.",
    );
    // Snapshot before the CLI reads the device, file or local tool.
    const catalog = object(await (await send("/recorders", "GET")).json());
    for (const entry of list(catalog.sources)) {
      const { id, folderId } = object(entry);
      check(typeof id === "string" && (folderId == null || typeof folderId === "string"));
      destinations.set(id, folderId ?? null);
    }
  }
  return async (source: string, recording: NormalizedRecording) => {
    check(auth.mode === "token" ? auth.source === source : destinations.has(source));
    return uploadRecording(send, source, recording, { expectedFolderId: destinations.get(source) });
  };
}
