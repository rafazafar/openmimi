import { NonRetryableError } from "cloudflare:workflows";
import { readLink } from "../shared/links";
import type { Word } from "../shared/transcript";
import type { Language, SpeechEngine } from "../shared/types";
import { failure } from "./ai";

export type Transcription = { words: Word[]; audio_duration_secs?: number; speaker_names?: Record<string, string> | null };

export const speechEngine = (env: Env): SpeechEngine => (env.ELEVENLABS_API_KEY ? "elevenlabs" : "cloudflare");
export const transcribe = (env: Env, ...rest: Rest): Promise<string> => (speechEngine(env) === "elevenlabs" ? transcribeElevenLabs : transcribeCloudflare)(env, ...rest);
/** A recording in storage. `address` is where the provider can fetch it, if it can be reached from outside. */
export type Stored = { size: number; open: () => Promise<R2ObjectBody>; address: string | null };
type Rest = [from: Stored | string, filename: string, language: Language, words?: string[]];
/** Cloudflare drops a request from a Workflow that is larger than 100 MiB, with "Network connection lost." The rest of the form needs some of it. */
const MAX_SENT = 99 * 1024 ** 2;

type NovaWord = { word?: string; punctuated_word?: string; start?: number; end?: number; speaker?: number };
type Nova = { metadata?: { duration?: number }; results?: { channels?: { alternatives?: { words?: NovaWord[] }[] }[] } };
/** Nova-3 is the one speech model on Workers AI that tells speakers apart. `multi` follows people who switch between Japanese and English. */
const NOVA_LANGUAGE = { auto: "multi", "ja+en": "multi", ja: "ja", en: "en" } as const satisfies Record<Language, string>;
/** Scripts written without spaces between words. */
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\u3000-\u303f\uff00-\uffef]/u;
/** Seconds by which Workers AI reports Nova-3's words too late, measured at 0.4 to 0.9 on two recordings. The speakers change on time, so without this the end of a sentence goes to the next person. */
const LATE = 0.5;
/** Nova-3 lists words without the spaces between them. */
export function fromNova(reply: Nova): Transcription {
  const words: Word[] = [];
  const heard = reply.results?.channels?.[0]?.alternatives?.[0]?.words ?? [], onTime = (at?: number) => (at === undefined ? null : Math.max(0, at - LATE));
  let before = "", turn = 0;
  for (const w of heard) {
    const text = w.punctuated_word ?? w.word;
    if (!text) continue;
    while (w.start !== undefined && (heard[turn + 1]?.start ?? Infinity) <= w.start - LATE) turn++;
    const speaker = heard[turn]!.speaker;
    if (before && !UNSPACED.test([...before].at(-1)!) && !UNSPACED.test([...text][0]!)) words.push({ text: " ", start: null, end: null, type: "spacing" });
    words.push({ text, start: onTime(w.start), end: onTime(w.end), type: "word", speaker_id: speaker === undefined ? null : `speaker_${speaker}` });
    before = text;
  }
  return { words, audio_duration_secs: reply.metadata?.duration };
}
async function transcribeCloudflare(env: Env, ...[from, , language]: Rest): Promise<string> {
  if (typeof from === "string") throw new NonRetryableError("Links to web pages and videos need an ElevenLabs API key on the server. Download the video and upload the file instead.");
  const audio = await from.open();
  const res = await env.AI.run("@cf/deepgram/nova-3", { audio: { body: audio.body, contentType: audio.httpMetadata?.contentType ?? "application/octet-stream" }, language: NOVA_LANGUAGE[language], diarize: true, punctuate: true, smart_format: true }, { returnRawResponse: true });
  if (!res.ok) throw await failure("Cloudflare Workers AI", res);
  return JSON.stringify(fromNova((await res.json()) as Nova));
}

/** Streams the recording from storage to ElevenLabs without holding it in memory, or tells it which link to read. A recording too large to send is read from its address. Returns the raw JSON text. */
async function transcribeElevenLabs(env: Env, ...[from, filename, language, words = []]: Rest): Promise<string> {
  const link = typeof from === "string" ? from : from.size > MAX_SENT ? from.address : null;
  const audio = link === null ? await (from as Stored).open() : null;
  const boundary = `openmimi-${crypto.randomUUID()}`;
  const fields: [string, string][] = [["model_id", "scribe_v3"], ["diarize", "true"], ["timestamps_granularity", "word"], ["tag_audio_events", "false"]];
  // Data-residency regions reject name inference.
  if (!env.ELEVENLABS_BASE_URL.includes(".residency.")) fields.push(["infer_speaker_names", "true"]);
  if (language !== "auto") fields.push(["language_code", language === "en" ? "en" : "ja"]);
  if (language === "ja+en") fields.push(["secondary_language_codes", "en"]);
  fields.push(...words.map((w): [string, string] => ["keyterms", w]));
  if (link !== null) fields.push(["source_url", link]);
  const enc = new TextEncoder(), safeName = filename.replace(/["\r\n\\]/g, "_");
  const head = enc.encode(fields.map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("")
    + (audio ? `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: application/octet-stream\r\n\r\n` : ""));
  const tail = enc.encode(`${audio ? "\r\n" : ""}--${boundary}--\r\n`);

  const { readable, writable } = new FixedLengthStream(head.length + (audio?.size ?? 0) + tail.length);
  const send = (async () => {
    const start = writable.getWriter(); await start.write(head); start.releaseLock();
    await audio?.body.pipeTo(writable, { preventClose: true });
    const end = writable.getWriter(); await end.write(tail); await end.close();
  })();
  const request = fetch(`${env.ELEVENLABS_BASE_URL}/v1/speech-to-text`, {
    method: "POST", body: readable,
    headers: { "xi-api-key": env.ELEVENLABS_API_KEY!, "content-type": `multipart/form-data; boundary=${boundary}` },
  });
  // Wait for the reply only: it can come before the upload ends, and a broken upload rejects the request too.
  send.catch(() => undefined);
  const res = await request;
  if (!res.ok) {
    const e = await failure("ElevenLabs", res);
    // One word it cannot take must not cost the whole transcript.
    if (words.length && /keyterm|keyword/i.test(e.message)) { console.warn("Transcribing without the vocabulary:", e.message); return transcribeElevenLabs(env, from, filename, language); }
    if (link !== null && /download the file/i.test(e.message)) {
      if (typeof from !== "string") throw new Error("ElevenLabs could not fetch this recording. Recordings over 99 MB need the path /p of this site to open without signing in. The README explains how to set this up in Cloudflare Access.");
      // Fetching a good YouTube video fails now and then and works a moment later. A web page without a video never will.
      const why = "No audio or video was found behind this link. Check that anyone can open it without signing in.";
      throw readLink(from)?.kind === "file" ? new NonRetryableError(why) : new Error(why);
    }
    throw e;
  }
  return res.text();
}

/** Lets one browser open one live transcription. The address holds a token that works once and expires after 15 minutes. */
export async function liveAddress(env: Env, language: Language): Promise<string> {
  if (!env.ELEVENLABS_API_KEY) throw new Error("Live transcription needs an ElevenLabs API key on the server.");
  const res = await fetch(`${env.ELEVENLABS_BASE_URL}/v1/single-use-token/realtime_scribe`, { method: "POST", headers: { "xi-api-key": env.ELEVENLABS_API_KEY } });
  if (!res.ok) throw await failure("ElevenLabs", res);
  const { token } = (await res.json()) as { token: string }, q = new URLSearchParams({ model_id: "scribe_v3_live", audio_format: "pcm_16000", commit_strategy: "vad", token });
  if (language !== "auto") q.set("language_code", language === "en" ? "en" : "ja");
  if (language === "ja+en") q.set("secondary_languages", "en");
  return `${env.ELEVENLABS_BASE_URL.replace(/^http/, "ws")}/v1/speech-to-text/realtime?${q}`;
}
