import { partReceipt, type UploadedPart } from "../uploads";
import { check, normalizeRecording, object } from "./normalize";
import type { IngestResult, NormalizedAudio, NormalizedRecording } from "./types";

export type BridgeRequest = (
  path: string,
  method: "POST" | "PUT",
  body: object,
  claim?: string,
) => Promise<Response>;

type Reservation = IngestResult & { partSize?: number; claim?: string };
export async function importReceipt(response: Response): Promise<Reservation> {
  const value = object(await response.json());
  const { status, id, claim, partSize, warnings, code, retryable } = value;
  check(
    status === "created" ||
      status === "existing" ||
      status === "enriched" ||
      status === "pending" ||
      status === "skipped" ||
      status === "failed",
    "Invalid import status.",
  );
  if (status === "created" || status === "existing" || status === "enriched" || claim !== undefined)
    check(typeof id === "string" && /^[\w-]+$/.test(id));
  if (claim !== undefined)
    check(
      status === "pending" &&
        typeof claim === "string" &&
        claim.length > 0 &&
        typeof partSize === "number" &&
        Number.isSafeInteger(partSize) &&
        partSize > 0 &&
        partSize <= 8 * 1024 ** 2,
    );
  check(id === undefined || typeof id === "string");
  check(warnings === undefined || (Array.isArray(warnings) && warnings.every((w) => typeof w === "string")));
  check(code === undefined || typeof code === "string");
  check(retryable === undefined || typeof retryable === "boolean");
  return {
    status,
    id,
    claim: typeof claim === "string" ? claim : undefined,
    partSize: typeof partSize === "number" ? partSize : undefined,
    warnings,
    code,
    retryable,
  };
}

async function* split(audio: Exclude<NormalizedAudio, { kind: "url" }>, partSize: number) {
  if (audio.kind === "blob") {
    for (let i = 0; i < audio.size; i += partSize) yield audio.blob.slice(i, i + partSize);
    return;
  }
  const reader = audio.open().getReader();
  let part = new Uint8Array(partSize),
    used = 0,
    size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      check((size += value.length) <= audio.size, "Oversized local stream.");
      for (let i = 0; i < value.length;) {
        const count = Math.min(partSize - used, value.length - i);
        part.set(value.subarray(i, i + count), used);
        used += count;
        i += count;
        if (used === partSize) {
          yield new Blob([part]);
          used = 0;
          part = new Uint8Array(partSize);
        }
      }
    }
    check(size === audio.size, "Truncated local stream.");
    if (used) yield new Blob([part.subarray(0, used)]);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Keep the attempt stable when retrying. Never send a remote URL or an entire file as JSON. */
export async function uploadRecording(
  send: BridgeRequest,
  source: string,
  input: NormalizedRecording,
  {
    progress,
    attempt = crypto.randomUUID(),
    expectedFolderId,
  }: {
    progress?: (fraction: number) => void;
    attempt?: string;
    expectedFolderId?: string | null;
  } = {},
) {
  check(/^[\w-]+$/.test(source));
  const { audio } = input;
  check(audio?.kind !== "url", "Resolve audio locally first.");
  check(audio?.kind !== "blob" || audio.blob.size === audio.size, "Incorrect local audio size.");
  const recording = normalizeRecording({
    ...input,
    audio: audio && { filename: audio.filename, contentType: audio.contentType, size: audio.size },
  });
  const path = "/recorders/" + source;
  const begin = async () =>
    importReceipt(await send(path + "/import", "POST", { recording, attempt, expectedFolderId }));
  const reservation = await begin();
  if (!reservation.claim || !audio) return reservation;
  const { claim, partSize, id } = reservation;
  check(
    partSize &&
      Number.isSafeInteger(partSize) &&
      partSize > 0 &&
      partSize <= 8 * 1024 ** 2 &&
      id &&
      /^[\w-]+$/.test(id),
  );
  const upload = path + "/uploads/" + id,
    parts: UploadedPart[] = [];
  let sent = 0;
  for await (const part of split(audio, partSize)) {
    const response = await send(upload + "/parts/" + (parts.length + 1), "PUT", part, claim);
    parts.push(await partReceipt(response, parts.length + 1));
    sent += part.size;
    progress?.(sent / audio.size);
  }
  try {
    return await importReceipt(await send(upload + "/finish", "POST", { recording, parts }, claim));
  } catch (e) {
    const status = await begin();
    if (status.status === "existing") return status;
    throw e;
  }
}
