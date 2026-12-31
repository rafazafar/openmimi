import type { Session, SpeechEngine } from "./accounts";
type Capabilities = { live: boolean; videoLinks: boolean; vocabulary: boolean; vocabularySurcharge: boolean };
export const speechCapabilities = {
  elevenlabs: { live: true, videoLinks: true, vocabulary: true, vocabularySurcharge: true },
  cloudflare: { live: false, videoLinks: false, vocabulary: false, vocabularySurcharge: false },
} satisfies Record<SpeechEngine, Capabilities>;

const unavailable: Capabilities = {
  live: false,
  videoLinks: false,
  vocabulary: false,
  vocabularySurcharge: false,
};

/** Older servers report only the engine for completed recordings. */
export function sessionSpeech({
  speech,
  liveSpeech,
}: Partial<Pick<Session, "speech" | "liveSpeech">>): Capabilities {
  const engine =
    speech && Object.hasOwn(speechCapabilities, speech) ? speechCapabilities[speech] : unavailable;
  return { ...engine, live: typeof liveSpeech === "boolean" ? liveSpeech : engine.live };
}
