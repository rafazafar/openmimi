import type { SpeechEngine } from "./accounts";
type Capabilities = { live: boolean; videoLinks: boolean; vocabulary: boolean; vocabularySurcharge: boolean };
export const speechCapabilities = {
  elevenlabs: { live: true, videoLinks: true, vocabulary: true, vocabularySurcharge: true },
  cloudflare: { live: false, videoLinks: false, vocabulary: false, vocabularySurcharge: false },
} satisfies Record<SpeechEngine, Capabilities>;
