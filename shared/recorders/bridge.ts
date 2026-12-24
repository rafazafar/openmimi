import type { UploadedPart } from "../uploads";
import { check, normalizeRecording } from "./normalize";
import type { IngestResult, NormalizedAudio, NormalizedRecording } from "./types";

export type BridgeRequest = (path: string, method: "POST" | "PUT", body: object, claim?: string) => Promise<Response>;

async function* split(audio: Exclude<NormalizedAudio, { kind: "url" }>, partSize: number) {
  if (audio.kind === "blob") {
    for (let i = 0; i < audio.size; i += partSize) yield audio.blob.slice(i, i + partSize);
    return;
  }
  const reader = audio.open().getReader();
  let part = new Uint8Array(partSize), used = 0, size = 0;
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
  } finally { await reader.cancel().catch(() => undefined); }
}

/** Keep the attempt stable when retrying. Never send a remote URL or an entire file as JSON. */
export async function uploadRecording(send: BridgeRequest, source: string, input: NormalizedRecording,
  { progress, attempt = crypto.randomUUID(), expectedFolderId }: {
    progress?: (fraction: number) => void; attempt?: string; expectedFolderId?: string | null;
  } = {}) {
  check(/^[\w-]+$/.test(source));
  const { audio } = input;
  check(audio?.kind !== "url", "Resolve audio locally first.");
  check(audio?.kind !== "blob" || audio.blob.size === audio.size, "Incorrect local audio size.");
  const recording = normalizeRecording({ ...input, audio: audio && { filename: audio.filename, contentType: audio.contentType, size: audio.size } });
  const path = "/recorders/" + source;
  const begin = async () => await (await send(path + "/import", "POST", { recording, attempt, expectedFolderId })).json() as IngestResult & { partSize?: number; claim?: string };
  const reservation = await begin();
  if (!reservation.claim || !audio) return reservation;
  const { claim, partSize, id } = reservation;
  check(partSize && Number.isSafeInteger(partSize) && partSize > 0 && partSize <= 8 * 1024 ** 2 && id && /^[\w-]+$/.test(id));
  const upload = path + "/uploads/" + id, parts: UploadedPart[] = [];
  let sent = 0;
  for await (const part of split(audio, partSize)) {
    const response = await send(upload + "/parts/" + (parts.length + 1), "PUT", part, claim);
    parts.push(await response.json() as UploadedPart);
    sent += part.size;
    progress?.(sent / audio.size);
  }
  try { return await (await send(upload + "/finish", "POST", { recording, parts }, claim)).json() as IngestResult; }
  catch (e) {
    const status = await begin();
    if (status.status === "existing") return status;
    throw e;
  }
}
