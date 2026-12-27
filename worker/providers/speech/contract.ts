import type { Language } from "../../../shared/meetings";
import type { SpeechEngine } from "../../../shared/accounts";
import type { Word } from "../../../shared/transcript";
export type Transcription = {
  language_code?: string;
  words: Word[];
  audio_duration_secs?: number;
  speaker_names?: Record<string, string> | null;
};

/** A recording in storage. `address` is where the provider can fetch it, if it can be reached from outside. */
export type Stored = { size: number; open: () => Promise<R2ObjectBody>; address: string | null };
export type AudioInput = [
  from: Stored | string,
  filename: string,
  language: Language,
  words?: string[],
  diarize?: boolean,
];

export interface SpeechProvider {
  id: SpeechEngine;
  /** Return JSON for the workflow checkpoint in object storage. */
  transcribe(env: Env, ...input: AudioInput): Promise<string>;
  liveAddress?(env: Env, language: Language): Promise<string>;
}
