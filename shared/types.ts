export const LANGUAGES = { "ja+en": "Japanese + English", ja: "Japanese", en: "English", auto: "Detect automatically" } as const;
export type Language = keyof typeof LANGUAGES;
export const isLanguage = (v: unknown): v is Language => typeof v === "string" && Object.hasOwn(LANGUAGES, v);

export type Status = "uploading" | "transcribing" | "summarizing" | "ready" | "failed";
export const isWorking = (s: Status) => s === "transcribing" || s === "summarizing";

export type Segment = { idx: number; speaker: string; start: number; end: number; text: string };

/** `segment` is the idx of the transcript segment that supports the point, so the UI can jump to it. */
export type Point = { text: string; segment: number };
export type ActionItem = Point & { owner: string | null; due: string | null };
export type Summary = { title: string; overview: string; topics: Point[]; decisions: Point[]; actions: ActionItem[] };

export type MeetingListItem = {
  id: string; name: string; status: Status; duration: number | null; createdAt: number;
  /** Where the search text was found, when searching. */
  match: string | null;
};
export type Meeting = Omit<MeetingListItem, "match"> & {
  language: Language; error: string | null; contentType: string;
  summary: Summary | null; speakers: Record<string, string>; segments: Segment[];
};
export type Session = { signedIn: boolean; missing: string[]; summaries: boolean; access: boolean };

export type UploadedPart = { partNumber: number; etag: string };
export const PART_SIZE = 8 * 1024 * 1024;
export const MAX_SIZE = 4 * 1024 ** 3;
