import type { Word } from "../shared/transcript";
import type { Language } from "../shared/types";
import { failure } from "./ai";

export type Transcription = { words: Word[]; audio_duration_secs?: number; speaker_names?: Record<string, string> | null };

/** Streams the recording from storage to ElevenLabs without holding it in memory. Returns the raw JSON text. */
export async function transcribe(env: Env, open: () => Promise<R2ObjectBody>, filename: string, language: Language, words: string[] = []): Promise<string> {
  const audio = await open();
  const boundary = `openmimi-${crypto.randomUUID()}`;
  const fields: [string, string][] = [["model_id", "scribe_v3"], ["diarize", "true"], ["timestamps_granularity", "word"], ["tag_audio_events", "false"]];
  // Data-residency regions reject name inference.
  if (!env.ELEVENLABS_BASE_URL.includes(".residency.")) fields.push(["infer_speaker_names", "true"]);
  if (language !== "auto") fields.push(["language_code", language === "en" ? "en" : "ja"]);
  if (language === "ja+en") fields.push(["secondary_language_codes", "en"]);
  fields.push(...words.map((w): [string, string] => ["keyterms", w]));
  const enc = new TextEncoder(), safeName = filename.replace(/["\r\n\\]/g, "_");
  const head = enc.encode(fields.map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("")
    + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--\r\n`);

  const { readable, writable } = new FixedLengthStream(head.length + audio.size + tail.length);
  const send = (async () => {
    const start = writable.getWriter(); await start.write(head); start.releaseLock();
    await audio.body.pipeTo(writable, { preventClose: true });
    const end = writable.getWriter(); await end.write(tail); await end.close();
  })();
  const request = fetch(`${env.ELEVENLABS_BASE_URL}/v1/speech-to-text`, {
    method: "POST", body: readable,
    headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "content-type": `multipart/form-data; boundary=${boundary}` },
  });
  // Wait for the reply only: it can come before the upload ends, and a broken upload rejects the request too.
  send.catch(() => undefined);
  const res = await request;
  if (!res.ok) {
    const e = await failure("ElevenLabs", res);
    // One word it cannot take must not cost the whole transcript.
    if (words.length && /keyterm|keyword/i.test(e.message)) { console.warn("Transcribing without the vocabulary:", e.message); return transcribe(env, open, filename, language); }
    throw e;
  }
  return res.text();
}
