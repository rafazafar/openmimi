import { uploadRecording } from "../shared/recorders/bridge";
import { https } from "../shared/recorders/http";
import { check, object } from "../shared/recorders/normalize";
import type { HttpTransport } from "../shared/recorders/ports";
import type { NormalizedRecording } from "../shared/recorders/types";

export async function client(origin: string, cookie: string, userId: string, http: HttpTransport = fetch) {
  const url = new URL(https(origin));
  check(url.pathname === "/" && !url.search, "Expected the OpenMimi origin.");
  const site = url.origin;
  async function send(path: string, method: string, data?: object, claim?: string) {
    const raw = data instanceof Blob, body = raw ? data : JSON.stringify(data);
    for (let i = 0; ; i++) {
      const response = await http(site + "/api" + path, {
        method, redirect: "error", body, signal: AbortSignal.timeout(90000),
        headers: { cookie, "X-Requested-With": "openmimi-bridge", ...(!raw ? { "Content-Type": "application/json" } : {}), ...(claim ? { "X-Recorder-Claim": claim } : {}) },
      }).catch(() => null);
      if (response?.ok) return response;
      await response?.body?.cancel();
      if (i === 2 || (response && response.status < 500 && response.status !== 429)) throw new Error("OpenMimi request failed.");
      await new Promise((done) => setTimeout(done, 500 * 2 ** i));
    }
  }
  const session = object(await (await send("/session", "GET")).json());
  check(session.signedIn === true && object(session.me).id === userId, "Check the OpenMimi session and principal.");
  return (source: string, recording: NormalizedRecording) => uploadRecording(send, source, recording);
}
