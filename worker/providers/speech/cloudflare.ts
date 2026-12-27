import { NonRetryableError } from "cloudflare:workflows";
import type { Language } from "../../../shared/meetings";
import { failure } from "../failure";
import type { Word } from "../../../shared/transcript";
import type { AudioInput, SpeechProvider, Transcription } from "./contract";
type NovaWord = { word?: string; punctuated_word?: string; start?: number; end?: number; speaker?: number };
type Nova = {
  metadata?: { duration?: number };
  results?: { channels?: { detected_language?: string; alternatives?: { words?: NovaWord[] }[] }[] };
};
/** Nova-3 is the one speech model on Workers AI that tells speakers apart. `multi` follows people who switch between Japanese and English. */
const NOVA_LANGUAGE = { auto: "multi", "ja+en": "multi", ja: "ja", en: "en" } as const satisfies Record<
  Language,
  string
>;
/** Scripts written without spaces between words. */
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\u3000-\u303f\uff00-\uffef]/u;
/** Seconds by which Workers AI reports Nova-3's words too late, measured at 0.4 to 0.9 on two recordings. The speakers change on time, so without this the end of a sentence goes to the next person. */
const LATE = 0.5;
/** Nova-3 lists words without the spaces between them. */
export function fromNova(reply: Nova): Transcription {
  const words: Word[] = [];
  const heard = reply.results?.channels?.[0]?.alternatives?.[0]?.words ?? [],
    onTime = (at?: number) => (at === undefined ? null : Math.max(0, at - LATE));
  let before = "",
    turn = 0;
  for (const w of heard) {
    const text = w.punctuated_word ?? w.word;
    if (!text) continue;
    while (w.start !== undefined && (heard[turn + 1]?.start ?? Infinity) <= w.start - LATE) turn++;
    const speaker = heard[turn]!.speaker;
    if (before && !UNSPACED.test([...before].at(-1)!) && !UNSPACED.test([...text][0]!))
      words.push({ text: " ", start: null, end: null, type: "spacing" });
    words.push({
      text,
      start: onTime(w.start),
      end: onTime(w.end),
      type: "word",
      speaker_id: speaker === undefined ? null : `speaker_${speaker}`,
    });
    before = text;
  }
  return {
    words,
    language_code: reply.results?.channels?.[0]?.detected_language,
    audio_duration_secs: reply.metadata?.duration,
  };
}
async function transcribeCloudflare(
  env: Env,
  ...[from, , language, , diarize = true]: AudioInput
): Promise<string> {
  if (typeof from === "string")
    throw new NonRetryableError(
      "Links to web pages and videos require ElevenLabs transcription. Download the video and upload the file instead.",
    );
  const audio = await from.open();
  const res = await env.AI.run(
    "@cf/deepgram/nova-3",
    {
      audio: { body: audio.body, contentType: audio.httpMetadata?.contentType ?? "application/octet-stream" },
      language: NOVA_LANGUAGE[language],
      diarize,
      punctuate: true,
      smart_format: true,
    },
    { returnRawResponse: true },
  );
  if (!res.ok) throw await failure("Cloudflare Workers AI", res);
  return JSON.stringify(fromNova((await res.json()) as Nova));
}

export const cloudflare: SpeechProvider = { id: "cloudflare", transcribe: transcribeCloudflare };
