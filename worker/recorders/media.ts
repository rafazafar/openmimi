import { manifests } from "../../shared/recorders/catalog";
import { https, UpstreamError } from "../../shared/recorders/http";
import { check, InvalidRecording, normalizeRecording } from "../../shared/recorders/normalize";
import type { HttpTransport } from "../../shared/recorders/ports";
import type {
  IngestResult,
  Manifest,
  NormalizedAudio,
  NormalizedRecording,
} from "../../shared/recorders/types";
import { MAX_SIZE } from "../../shared/uploads";
import type { User } from "../auth";
import { audioKey } from "../db";
import { endingOf, typeByName, uploadStream } from "../links";
import type { Source } from "./config";
import { finish, measuredManifest, openClaim, reserve } from "./import";
import { plaudOpus } from "./plaud-opus";
import { fingerprint, releaseUpload, saveUploadSize } from "./store";

const PRESIGNED_AUDIO_TYPES: Record<string, string> = {
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mpeg",
  "audio/mp4": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/wav": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/ogg": "audio/ogg",
  "audio/opus": "audio/ogg",
  "audio/webm": "audio/webm",
  "audio/flac": "audio/flac",
  "audio/x-flac": "audio/flac",
  "audio/aac": "audio/aac",
};

function inspect(type: string, data: Uint8Array, extended = false) {
  const text = new TextDecoder().decode(data.subarray(0, 12));
  const valid =
    type === "audio/wav"
      ? text.startsWith("RIFF") && text.endsWith("WAVE")
      : type === "audio/ogg"
        ? text.startsWith("OggS")
        : type === "audio/mp4"
          ? String.fromCharCode(...data.slice(4, 8)) === "ftyp"
          : type === "audio/mpeg"
            ? text.startsWith("ID3") || (data[0] === 255 && (data[1]! & 224) === 224)
            : extended &&
              (type === "audio/flac"
                ? text.startsWith("fLaC")
                : type === "audio/webm"
                  ? data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3
                  : type === "audio/aac"
                    ? text.startsWith("ADIF") || (data[0] === 255 && (data[1]! & 240) === 240)
                    : false);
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
  { knownSize = true, extended = false }: { knownSize?: boolean; extended?: boolean } = {},
): Promise<IngestResult> {
  const origin =
    m.audio && !m.segments.length && !m.summary && env.APP_URL ? new URL(https(env.APP_URL)).origin : "";
  const result = await reserve(env, user, s, m, attempt, { authoritative: true, measureSize: !knownSize });
  if (!body || !result.claim || !result.id || !m.audio) {
    await body?.cancel().catch(() => undefined);
    return result;
  }
  let manifest = result.measured ?? m;
  const { id, claim } = result,
    { upload, size } = await openClaim(env, user, s, id, claim, manifest);
  const expected = knownSize || result.measured ? size : undefined;
  const attemptKey = { id, claim, uploadId: upload.uploadId };
  const object = await env.FILES.head(audioKey(id));
  const audio = m.audio;
  let parts: R2UploadedPart[] = [];
  try {
    let measured: number;
    if (object) {
      await body.cancel().catch(() => undefined);
      measured = object.size;
    } else {
      const streamed = await uploadStream(body, upload, expected, (data) =>
        inspect(audio.contentType, data, extended),
      );
      parts = streamed.parts;
      measured = streamed.size;
    }
    if (expected === undefined) {
      manifest = measuredManifest(m, measured);
      await saveUploadSize(env.DB, attemptKey, measured, await fingerprint(manifest, s.folderId));
    }
  } catch (e) {
    // Only release this attempt if the object does not exist. A retry can use a completed object.
    if (!object) {
      await upload.abort().catch(() => undefined);
      await releaseUpload(env.DB, attemptKey);
    }
    throw e;
  }
  return finish(env, user, s, id, claim, manifest, parts, origin);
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

function resolvePresignedContentType(
  headerType: string | null,
  hintType: string | null | undefined,
  filename: string | null | undefined,
  url: string,
): string {
  const bare = headerType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (bare && PRESIGNED_AUDIO_TYPES[bare]) return PRESIGNED_AUDIO_TYPES[bare]!;
  const hint = hintType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (hint && PRESIGNED_AUDIO_TYPES[hint]) return PRESIGNED_AUDIO_TYPES[hint]!;
  const fromName = filename ? typeByName(filename) : undefined;
  if (fromName && PRESIGNED_AUDIO_TYPES[fromName]) return PRESIGNED_AUDIO_TYPES[fromName]!;
  const fromUrl = typeByName(new URL(url).pathname);
  if (fromUrl && PRESIGNED_AUDIO_TYPES[fromUrl]) return PRESIGNED_AUDIO_TYPES[fromUrl]!;
  if (bare === "" || bare === "application/octet-stream" || bare === "binary/octet-stream") {
    return "audio/mpeg";
  }
  throw new InvalidRecording("Unsupported provider audio type.");
}

export async function ingestPresignedAudio(
  env: Env,
  s: Source,
  user: User,
  attempt: string,
  record: Omit<Manifest, "audio">,
  presignedUrl: string,
  options: { http?: HttpTransport; contentType?: string | null; filename?: string | null } = {},
): Promise<IngestResult> {
  const safeUrl = https(presignedUrl);
  const http = options.http ?? fetch;
  const res = await http(safeUrl, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(300000),
  });
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel().catch(() => undefined);
    throw new UpstreamError(res.status);
  }

  let body = res.body;
  try {
    const contentType = resolvePresignedContentType(
      res.headers.get("Content-Type"),
      options.contentType,
      options.filename,
      safeUrl,
    );
    const filename =
      options.filename && options.filename.trim()
        ? options.filename.trim().slice(0, 200)
        : "recording." + endingOf("", contentType);
    const rawLength = res.headers.get("Content-Length");
    const headerSize = rawLength ? Number(rawLength) : NaN;
    const isPlaudOpus =
      manifests[s.provider].rawOpus &&
      res.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() === "audio/opus";
    const validLength = Number.isSafeInteger(headerSize) && headerSize > 0;
    // Ogg pages add headers. The output size is known only after conversion.
    const knownSize = validLength && !isPlaudOpus;
    if (rawLength && (!validLength || headerSize > MAX_SIZE)) {
      throw new InvalidRecording("Invalid provider audio size.");
    }

    if (isPlaudOpus) body = plaudOpus(body, record.duration, validLength ? headerSize : undefined);
    const provisional = normalizeRecording({
      ...record,
      audio: { filename, size: knownSize ? headerSize : 1, contentType },
    });
    return await ingest(env, s, user, attempt, provisional, body, { knownSize, extended: true });
  } finally {
    if (!body.locked) await body.cancel().catch(() => undefined);
  }
}
