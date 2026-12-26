import type { Runtime } from "../../aiConfig";
import { NonRetryableError } from "cloudflare:workflows";
import type { Language } from "../../../shared/meetings";
import { failure } from "../failure";
import { readLink } from "../../../shared/links";
import type { AudioInput, SpeechProvider, Stored } from "./contract";
/** Cloudflare drops a request from a Workflow that is larger than 100 MiB, with "Network connection lost." The rest of the form needs some of it. */
const MAX_SENT = 99 * 1024 ** 2;

/** Streams the recording from storage to ElevenLabs without holding it in memory, or tells it which link to read. A recording too large to send is read from its address. Returns the raw JSON text. */
async function transcribeElevenLabs(
  env: Runtime,
  ...[from, filename, language, words = [], diarize = true]: AudioInput
): Promise<string> {
  const link = typeof from === "string" ? from : from.size > MAX_SENT ? from.address : null;
  const audio = link === null ? await (from as Stored).open() : null;
  const boundary = `openmimi-${crypto.randomUUID()}`;
  const fields: [string, string][] = [
    ["model_id", env.speechModel ?? "scribe_v3"],
    ["diarize", String(diarize)],
    ["timestamps_granularity", "word"],
    ["tag_audio_events", "false"],
  ];
  // Data-residency regions reject name inference.
  if (diarize && !env.ELEVENLABS_BASE_URL.includes(".residency."))
    fields.push(["infer_speaker_names", "true"]);
  if (language !== "auto") fields.push(["language_code", language === "en" ? "en" : "ja"]);
  if (language === "ja+en") fields.push(["secondary_language_codes", "en"]);
  fields.push(...words.map((w): [string, string] => ["keyterms", w]));
  if (link !== null) fields.push(["source_url", link]);
  const enc = new TextEncoder(),
    safeName = filename.replace(/["\r\n\\]/g, "_");
  const head = enc.encode(
    fields
      .map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
      .join("") +
      (audio
        ? `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: application/octet-stream\r\n\r\n`
        : ""),
  );
  const tail = enc.encode(`${audio ? "\r\n" : ""}--${boundary}--\r\n`);

  const { readable, writable } = new FixedLengthStream(head.length + (audio?.size ?? 0) + tail.length);
  const send = (async () => {
    const start = writable.getWriter();
    await start.write(head);
    start.releaseLock();
    await audio?.body.pipeTo(writable, { preventClose: true });
    const end = writable.getWriter();
    await end.write(tail);
    await end.close();
  })();
  const request = fetch(`${env.ELEVENLABS_BASE_URL}/v1/speech-to-text`, {
    method: "POST",
    redirect: "manual",
    body: readable,
    headers: {
      "xi-api-key": env.ELEVENLABS_API_KEY!,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
  });
  // Wait for the reply only: it can come before the upload ends, and a broken upload rejects the request too.
  send.catch(() => undefined);
  const res = await request;
  if (!res.ok) {
    const e = await failure("ElevenLabs", res);
    // One word it cannot take must not cost the whole transcript.
    if (words.length && /keyterm|keyword/i.test(e.message)) {
      console.warn("Transcribing without the vocabulary.");
      return transcribeElevenLabs(env, from, filename, language, [], diarize);
    }
    if (link !== null && /download the file/i.test(e.message)) {
      if (typeof from !== "string")
        throw new Error(
          "ElevenLabs could not fetch this recording. Recordings over 99 MB need the path /p of this site to open without signing in. The README explains how to set this up in Cloudflare Access.",
        );
      // Fetching a good YouTube video fails now and then and works a moment later. A web page without a video never will.
      const why =
        "No audio or video was found behind this link. Check that anyone can open it without signing in.";
      throw readLink(from)?.kind === "file" ? new NonRetryableError(why) : new Error(why);
    }
    if (env.managedAI) throw new Error("Transcription provider returned HTTP " + res.status);
    throw e;
  }
  return res.text();
}

/** Lets one browser open one live transcription. The address holds a token that works once and expires after 15 minutes. */
export async function liveAddress(env: Runtime, language: Language): Promise<string> {
  if (!env.ELEVENLABS_API_KEY)
    throw new Error("Select an ElevenLabs connection for real-time transcription in AI settings.");
  const res = await fetch(`${env.ELEVENLABS_BASE_URL}/v1/single-use-token/realtime_scribe`, {
    method: "POST",
    redirect: "manual",
    headers: { "xi-api-key": env.ELEVENLABS_API_KEY },
  });
  if (!res.ok) {
    if (env.managedAI) throw new Error("Live provider returned HTTP " + res.status);
    throw await failure("ElevenLabs", res);
  }
  const { token } = (await res.json()) as { token: string },
    q = new URLSearchParams({
      model_id: env.speechModel ?? "scribe_v3_live",
      audio_format: "pcm_16000",
      commit_strategy: "vad",
      token,
    });
  if (language !== "auto") q.set("language_code", language === "en" ? "en" : "ja");
  if (language === "ja+en") q.set("secondary_languages", "en");
  return `${env.ELEVENLABS_BASE_URL.replace(/^http/, "ws")}/v1/speech-to-text/realtime?${q}`;
}
export const elevenlabs: SpeechProvider = { id: "elevenlabs", transcribe: transcribeElevenLabs, liveAddress };
