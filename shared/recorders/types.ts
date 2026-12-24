import type { Written } from "../languages";
import type { Summary } from "../minutes";
import type { Language, Segment } from "../types";

export const PROVIDERS = ["storage", "plaud", "comu", "omi", "pocket", "clip", "essential", "onemira", "hidock"] as const;
export type Provider = typeof PROVIDERS[number];
export type Capabilities = Record<"audio" | "transcript" | "summary" | "live" | "webhooks" | "directHardware", boolean>;
export interface RecorderDescriptor {
  id: string;
  provider: Provider;
  name: string;
  models: string[];
  tier: 1 | 2 | 3;
  standing: "official" | "unofficial";
  official: boolean;
  unofficial: boolean;
  experimental: boolean;
  runtime: "worker" | "local" | "both" | "partner";
  state: "available" | "disabled" | "stub";
  reason?: string;
  capabilities: Capabilities;
}
export type AudioManifest = { filename: string; contentType: string; size: number };
export type NormalizedAudio = (AudioManifest & ({ kind: "blob"; blob: Blob } | { kind: "stream"; open(): ReadableStream<Uint8Array> }))
  | { kind: "url"; url: string; expiresAt: number; refresh(): Promise<NormalizedAudio> };
export type Reference = { kind: string; externalId: string; title?: string };
export type NormalizedRecording = Reference & {
  provider: Provider; revision?: string; title: string; createdAt: number; duration: number | null; language: Language;
  segments: Segment[]; speakers: Record<string, string>; timed: boolean;
  summary: Summary | null; summaryLanguage?: Written;
  translation?: { language: Written; lines: string[] };
  audio?: NormalizedAudio;
};
export type Manifest = Omit<NormalizedRecording, "audio"> & { audio?: AudioManifest };
export type IngestResult = {
  status: "created" | "existing" | "enriched" | "pending" | "skipped" | "failed";
  id?: string; warnings?: string[]; code?: string; retryable?: boolean;
};
export type Query = { kind?: string; cursor?: string; limit?: number; start?: string; end?: string; tags?: string[] };
export type Selection = { audio?: boolean; transcript?: boolean; summary?: boolean; summaryId?: string };
export interface RecorderAdapter {
  descriptor: RecorderDescriptor;
  list?(query: Query, signal?: AbortSignal): Promise<{ items: Reference[]; next?: string }>;
  read?(ref: Reference, selection?: Selection, signal?: AbortSignal): Promise<NormalizedRecording | null>;
  parseEvent?(verified: unknown): NormalizedRecording | null;
  capture?(signal?: AbortSignal): AsyncIterable<Uint8Array>;
  close?(): Promise<void>;
}
