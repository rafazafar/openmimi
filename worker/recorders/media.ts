import { https, UpstreamError } from "../../shared/recorders/http";
import { check, InvalidRecording, normalizeRecording } from "../../shared/recorders/normalize";
import type { Manifest, NormalizedAudio, NormalizedRecording } from "../../shared/recorders/types";
import { MAX_SIZE } from "../../shared/uploads";
import type { User } from "../auth";
import { audioKey } from "../db";
import { endingOf, uploadStream } from "../links";
import type { Source } from "./config";
import { finish, openClaim, reserve } from "./import";

function inspect(type: string, data: Uint8Array) {
  const text = new TextDecoder().decode(data.subarray(0, 12));
  const valid =
    type === "audio/wav"
      ? text.startsWith("RIFF") && text.endsWith("WAVE")
      : type === "audio/ogg"
        ? text.startsWith("OggS")
        : type === "audio/mp4"
          ? String.fromCharCode(...data.slice(4, 8)) === "ftyp"
          : type === "audio/mpeg" &&
            (text.startsWith("ID3") || (data[0] === 255 && (data[1]! & 224) === 224));
  check(valid, "Invalid provider audio.");
}
async function download(
  s: Source,
  audio: NormalizedAudio,
  refresh = true,
): Promise<{ body: ReadableStream<Uint8Array>; audio: Manifest["audio"] }> {
  check(
    audio.kind === "url" && s.audioHosts.includes(new URL(https(audio.url)).hostname),
    "Unexpected media host.",
  );
  const r =
    audio.expiresAt > Date.now()
      ? await fetch(audio.url, { redirect: "manual", signal: AbortSignal.timeout(300000) })
      : null;
  if (!r || [401, 403].includes(r.status)) {
    await r?.body?.cancel();
    check(refresh);
    return download(s, await audio.refresh(), false);
  }
  if (r.status !== 200) {
    await r.body?.cancel();
    throw new UpstreamError(r.status);
  }
  check(r.body);
  const contentType = r.headers.get("Content-Type")?.split(";")[0]?.trim();
  const size = Number(r.headers.get("Content-Length"));
  if (
    !contentType ||
    !["audio/mpeg", "audio/ogg", "audio/mp4", "audio/wav"].includes(contentType) ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > MAX_SIZE
  ) {
    await r.body.cancel();
    throw new InvalidRecording("Invalid provider audio metadata.");
  }
  return { body: r.body, audio: { filename: "recording." + endingOf("", contentType), size, contentType } };
}
export async function ingest(
  env: Env,
  s: Source,
  user: User,
  attempt: string,
  m: Manifest,
  body?: ReadableStream<Uint8Array>,
) {
  const origin =
    m.audio && !m.segments.length && !m.summary && env.APP_URL ? new URL(https(env.APP_URL)).origin : "";
  const result = await reserve(env, user, s, m, attempt, true);
  if (!body || !result.claim || !result.id || !m.audio) {
    await body?.cancel();
    return result;
  }
  const { id, claim } = result,
    { upload, size } = await openClaim(env, user, s, id, claim, m);
  const object = await env.FILES.head(audioKey(id));
  let parts: R2UploadedPart[] = [];
  if (object) await body.cancel();
  else
    try {
      parts = (await uploadStream(body, upload, size, (data) => inspect(m.audio!.contentType, data))).parts;
    } catch (e) {
      await upload.abort().catch(() => undefined);
      // No object was completed. Release this attempt so a fresh job can retry immediately.
      await env.DB.prepare(
        `DELETE FROM meetings WHERE id=? AND upload_id=? AND status='uploading'
      AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id=meetings.id AND claim_id=? AND state='reserved')`,
      )
        .bind(id, upload.uploadId, claim)
        .run();
      throw e;
    }
  return finish(env, user, s, id, claim, m, parts, origin);
}
export async function ingestCloud(env: Env, s: Source, user: User, job: string, record: NormalizedRecording) {
  const media = record.audio && (await download(s, record.audio));
  try {
    return await ingest(
      env,
      s,
      user,
      job,
      normalizeRecording({ ...record, audio: media?.audio }),
      media?.body,
    );
  } finally {
    if (media && !media.body.locked) await media.body.cancel().catch(() => undefined);
  }
}
