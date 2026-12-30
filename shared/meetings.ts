import type { Insight } from "./insights";
import type { Summary } from "./minutes";
import type { Notes } from "./notes";
import type { TranslationState } from "./words";
import type { Access } from "./library";
export const LANGUAGES = {
  "ja+en": "Japanese + English",
  ja: "Japanese",
  en: "English",
  auto: "Detect automatically",
} as const;
export type Language = keyof typeof LANGUAGES;
export const isLanguage = (v: unknown): v is Language => typeof v === "string" && Object.hasOwn(LANGUAGES, v);

export type Status = "uploading" | "transcribing" | "summarizing" | "ready" | "failed";
export const isWorking = (s: Status) => s === "transcribing" || s === "summarizing";

export type Segment = { idx: number; speaker: string; start: number; end: number; text: string };
export type MeetingListItem = Access & {
  id: string;
  name: string;
  status: Status;
  bot?: import("./runner").Phase | null;
  duration: number | null;
  createdAt: number;
  folderId: string | null;
  contentType: string;
  language: Language;
  /** A public link opens it right now. */
  isPublic: boolean;
  /** When it was moved to the trash. */
  deletedAt: number | null;
  /** Where the search text was found, when searching. */
  match: string | null;
  /** Timestamp in seconds of the matching transcript segment, when searching. */
  matchAt?: number | null;
  matchSpeaker?: string | null;
};
export type Meeting = Omit<MeetingListItem, "match"> & {
  error: string | null;
  /** Only the owner can retry a failed or cancelled Meet job. */
  retryMeetUrl?: string | null;
  /** The link it was made from. */ link: string | null;
  /** Its file is here. A meeting without a link or a stored file is text only. */ stored: boolean;
  importedTranscript?: boolean;
  timed?: boolean;
  versions?: import("./summaryVersions").Versions;
  summary: Summary | null;
  /** Which version of the minutes this is. */ rev: number;
  /** Someone changed them by hand. */ edited: boolean;
  template: string | null;
  minutesLanguage: string | null;
  speakers: Record<string, string>;
  segments: Segment[];
  /** What the AI noticed. null: not asked yet. */ insights: Insight[] | null;
  notes: Notes;
  translations: TranslationState[];
};
