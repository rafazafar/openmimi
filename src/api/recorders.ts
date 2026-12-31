import { checkedPath, type Method } from "../../shared/contracts/routes";
import type {
  Connection,
  Create,
  Edit,
  Issued,
  PlaudPage,
  PlaudRecordings,
  PlaudSelection,
  PlaudSyncOptions,
  Rotation,
  Saved,
  Summary as RecorderSource,
} from "../../shared/recorders/connections";
import { uploadRecording } from "../../shared/recorders/bridge";
import type { NormalizedRecording } from "../../shared/recorders/types";
import { call, persist } from "./transport";

export async function recorderRequest<T>(path: string, body?: object, signal?: AbortSignal) {
  return (
    await call(checkedPath(body ? "POST" : "GET", "/recorders" + path), body ? "POST" : "GET", body, signal)
  ).json() as Promise<T>;
}
// A retry of the same in-memory recording must resume its upload reservation.
const recordingAttempts = new WeakMap<NormalizedRecording, string>();
export async function sendRecording(
  source: RecorderSource,
  recording: NormalizedRecording,
  progress: (fraction: number) => void,
  project?: string,
) {
  const destination = project === undefined ? "" : "?project=" + encodeURIComponent(project);
  const attempt = recordingAttempts.get(recording) ?? crypto.randomUUID();
  recordingAttempts.set(recording, attempt);
  const result = await uploadRecording(
    (path, method, body, claim) =>
      persist(() =>
        call(
          checkedPath(method, path + destination),
          method,
          body,
          undefined,
          claim ? { "X-Recorder-Claim": claim } : undefined,
        ),
      ),
    source.id,
    recording,
    { attempt, progress, expectedFolderId: (project ?? source.folderId) || null },
  );
  if (result.status === "pending" || result.status === "failed" || result.status === "skipped") {
    throw new Error("Import incomplete. Please try again.");
  }
  return result;
}

const connections = "/recorders/connections";
async function manage<T>(suffix: string, method: Method, body?: object, revision?: number): Promise<T> {
  const response = await call(
    checkedPath(method, connections + suffix),
    method,
    body,
    undefined,
    revision === undefined ? undefined : { "If-Match": `"${revision}"` },
  );
  return response.status === 204 ? (undefined as T) : (response.json() as Promise<T>);
}
export const createConnection = (data: Create) => manage<Saved>("", "POST", data);
export const editConnection = (id: string, data: Edit) => manage<Saved>("/" + id, "PATCH", data);
export const testConnection = (id: string) =>
  manage<{ ok: true; checked: "vendor" | "configuration"; connection: Connection }>(
    "/" + id + "/test",
    "POST",
    {},
  );
export const rotateWebhook = (s: Connection) =>
  manage<Rotation>("/" + s.id + "/rotate-webhook", "POST", {}, s.revision);
export const issueBridge = (s: Connection) =>
  manage<Issued>("/" + s.id + "/bridge-token", "POST", { replace: s.hasBridgeToken }, s.revision);
export const revokeBridge = (s: Connection) =>
  manage<void>("/" + s.id + "/bridge-token", "DELETE", undefined, s.revision);
export const disconnect = (s: Connection) => manage<void>("/" + s.id, "DELETE", undefined, s.revision);

export async function startPlaudOAuth(data: {
  connectionId?: string;
  label?: string;
  folderId?: string | null;
  autoSync?: boolean;
  syncOptions?: Partial<PlaudSyncOptions>;
}) {
  return (await call(checkedPath("POST", "/integrations/plaud/start"), "POST", data)).json() as Promise<{
    authorizeUrl: string;
    redirectUri: string;
  }>;
}

export async function syncPlaudOAuth(id: string) {
  return (
    await call(checkedPath("POST", "/integrations/plaud/" + id + "/sync"), "POST", {})
  ).json() as Promise<{ jobId: string; status: "syncing" }>;
}

export async function plaudRecordings(
  source: Pick<Connection, "id" | "revision">,
  page: PlaudPage,
  signal: AbortSignal,
) {
  const path = checkedPath("POST", "/integrations/plaud/" + source.id + "/recordings");
  return (
    await call(path, "POST", { revision: source.revision, ...page }, signal)
  ).json() as Promise<PlaudRecordings>;
}

export async function importPlaudFile(
  source: Pick<Connection, "id" | "revision">,
  selection: PlaudSelection,
) {
  const path = checkedPath("POST", "/integrations/plaud/" + source.id + "/import");
  return (
    await call(path, "POST", { revision: source.revision, ...selection }, AbortSignal.timeout(30000))
  ).json() as Promise<{ job: string }>;
}

export async function disconnectPlaudOAuth(id: string) {
  await call(checkedPath("POST", "/integrations/plaud/" + id + "/disconnect"), "POST", {});
}
