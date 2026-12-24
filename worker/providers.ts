import type { Language } from "../shared/meetings";
import { cloudflare } from "./providers/speech/cloudflare";
import { elevenlabs } from "./providers/speech/elevenlabs";
import type { AudioInput, SpeechProvider } from "./providers/speech/contract";
export type { Transcription, Stored } from "./providers/speech/contract";

const provider = (env: Env): SpeechProvider => (env.ELEVENLABS_API_KEY ? elevenlabs : cloudflare);
export const speechEngine = (env: Env) => provider(env).id;
export const transcribe = (env: Env, ...input: AudioInput) => provider(env).transcribe(env, ...input);
export async function liveAddress(env: Env, language: Language) {
  const speech = provider(env);
  if (!speech.liveAddress) throw new Error("Live transcription needs an ElevenLabs API key on the server.");
  return speech.liveAddress(env, language);
}
