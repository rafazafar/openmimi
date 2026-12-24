import { NonRetryableError } from "cloudflare:workflows";
import { type Link, readLink } from "../shared/links";
import { MAX_SIZE, PART_SIZE } from "../shared/uploads";
import { audioKey } from "./db";

/** Asks YouTube or TikTok what a video is called. The name is only a nicety, so it is never worth waiting for. */
export async function linkTitle(l: Link): Promise<string | null> {
  const api =
    l.kind === "youtube"
      ? "https://www.youtube.com/oembed?format=json&url="
      : l.kind === "tiktok"
        ? "https://www.tiktok.com/oembed?url="
        : null;
  if (!api) return null;
  const r = await fetch(api + encodeURIComponent(l.url), { signal: AbortSignal.timeout(4000) })
    .then((x) => (x.ok ? (x.json() as Promise<{ title?: unknown }>) : null))
    .catch(() => null);
  return typeof r?.title === "string" && r.title.trim() ? r.title.trim().slice(0, 200) : null;
}

export const MEDIA: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  webm: "audio/webm",
  flac: "audio/flac",
  aac: "audio/aac",
  mov: "video/quicktime",
};
export const typeByName = (name: string) => MEDIA[name.split(".").pop()?.toLowerCase() ?? ""];
/** What to put after the name of a downloaded recording. The name it was uploaded with knows best. */
export const endingOf = (filename: string, type: string) => {
  const bare = type.split(";")[0]!.trim();
  return typeByName(filename)
    ? filename.split(".").pop()!.toLowerCase()
    : (Object.keys(MEDIA).find((k) => MEDIA[k] === bare) ?? bare.split("/").pop()!.replace(/^x-/, ""));
};
const given = (r: Response) => {
  const d = r.headers.get("content-disposition") ?? "",
    star = /filename\*=(?:UTF-8|utf-8)''([^;]+)/.exec(d)?.[1];
  try {
    return star ? decodeURIComponent(star) : (/filename="?([^";]+)"?/.exec(d)?.[1] ?? null);
  } catch {
    return null;
  }
};

/** Follows redirects by hand, so that a public link cannot lead into a private network. */
async function open(url: string): Promise<Response> {
  for (let hops = 0; hops < 6; hops++) {
    const res = await fetch(url, {
        redirect: "manual",
        headers: { accept: "audio/*,video/*;q=0.9,*/*;q=0.5" },
      }),
      to = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!to) return res;
    const next = readLink(new URL(to, url).href);
    if (!next) break;
    // The address itself, not the tidied one: a signed link breaks when anything in it changes.
    url = new URL(to, url).href;
  }
  throw new NonRetryableError("This link leads somewhere that cannot be opened.");
}
/** Copies the file behind a link into storage. null: the link is a web page, which may still hold a video ElevenLabs can find. */
export async function copyLink(
  env: Env,
  id: string,
  url: string,
): Promise<{ type: string; size: number; name: string | null } | null> {
  const res = await open(url),
    declared = res.headers.get("content-type")?.split(";")[0]!.trim().toLowerCase() ?? "",
    name = given(res);
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    const e = `The link could not be opened (${res.status}). Check that anyone can open it without signing in.`;
    throw res.status >= 500 || res.status === 429 ? new Error(e) : new NonRetryableError(e);
  }
  const type = /^(audio|video)\/[\w.+-]+$/.test(declared)
    ? declared
    : (typeByName(name ?? "") ?? typeByName(new URL(url).pathname));
  if (declared.startsWith("text/html") || !type) {
    await res.body.cancel();
    if (declared.startsWith("text/html")) return null;
    throw new NonRetryableError("This link does not lead to an audio or video file.");
  }
  if (Number(res.headers.get("content-length")) > MAX_SIZE) {
    await res.body.cancel();
    throw new NonRetryableError("Files can be at most 4 GB.");
  }
  // In parts, because many servers do not say how long a file is.
  const upload = await env.FILES.createMultipartUpload(audioKey(id), { httpMetadata: { contentType: type } });
  try {
    const { size, parts } = await uploadStream(res.body, upload);
    await upload.complete(parts);
    return { type, size, name };
  } catch (e) {
    await upload.abort().catch(() => undefined);
    throw e;
  }
}

export async function uploadStream(
  body: ReadableStream<Uint8Array>,
  upload: R2MultipartUpload,
  expected?: number,
  inspect?: (prefix: Uint8Array) => void,
) {
  const parts: R2UploadedPart[] = [],
    reader = body.getReader();
  const write = async (part: Uint8Array) => {
    if (!parts.length) inspect?.(part);
    parts.push(await upload.uploadPart(parts.length + 1, part));
  };
  let size = 0,
    part = new Uint8Array(PART_SIZE),
    filled = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      for (let from = 0; value && from < value.length;) {
        const n = Math.min(value.length - from, PART_SIZE - filled);
        part.set(value.subarray(from, from + n), filled);
        filled += n;
        from += n;
        if (size + filled > (expected ?? MAX_SIZE))
          throw new NonRetryableError("The recording exceeds its size limit.");
        if (filled === PART_SIZE) {
          await write(part);
          size += filled;
          part = new Uint8Array(PART_SIZE);
          filled = 0;
        }
      }
      if (done) break;
    }
    if (filled) {
      await write(part.subarray(0, filled));
      size += filled;
    }
    if (!size) throw new NonRetryableError("The file is empty.");
    if (expected !== undefined && size !== expected) throw new Error("Incomplete recording.");
    return { parts, size };
  } catch (e) {
    await reader.cancel().catch(() => undefined);
    throw e;
  }
}
