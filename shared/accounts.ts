import type { CalendarProvider } from "./calendar";
import type { Written } from "./languages";
export type Person = {
  id: string;
  name: string;
  email: string | null;
  /** Changes with every new picture. null: none. */ picture: number | null;
};
/** A remembered speaker name shared across meetings in the workspace. */
export type SpeakerPerson = {
  id: string;
  name: string;
  meetings: number;
  updatedAt: number;
};
export const ROLES = ["admin", "member"] as const;
/** Admins change the workspace settings and everybody's role. */
export type Role = (typeof ROLES)[number];
export type Member = Person & {
  role: Role;
  /** Named in ADMIN_EMAIL, so the role cannot be changed here. */ fixed: boolean;
  joined: number;
  records: number;
};
const RECORDING_ACTIONS = ["bot", "tab", "screen", "mic", "upload", "url", "recorder"] as const;
export type RecordingAction = (typeof RECORDING_ACTIONS)[number];
export function isRecordingPins(value: unknown): value is RecordingAction[] {
  return (
    Array.isArray(value) &&
    value.length <= RECORDING_ACTIONS.length &&
    value.every((id) => RECORDING_ACTIONS.includes(id)) &&
    new Set(value).size === value.length
  );
}

/** Choices that follow a person to every browser. */
export type UserSettings = {
  /** Left to right beside Record. An empty array hides all shortcuts. */
  recordingPins?: RecordingAction[];
  autoTranslate?: boolean;
  bilingualMinutes?: boolean;
  /** The language minutes are written in. Missing: the language of the meeting. */ minutesLanguage?: Written;
  /** Ids of favourite templates. */ favorites?: string[];
  /** Shows the words while recording. */ live?: boolean;
  /** Emails to get. Missing: yes. */ mailReady?: boolean;
  mailShared?: boolean;
  mailComments?: boolean;
  /** Missing: English. */ mailLanguage?: "en" | "ja";
};
export const DEFAULT_KNOWLEDGE_AUTO = true;
export type WorkspaceSettings = {
  knowledgeAuto: boolean;
  name: string;
  /** When the logo was uploaded. */ logo: number | null;
  /** Who can open new records: only the person who made them, or everyone. */ newRecords:
    "private" | "everyone";
  /** Online meetings are recorded with picture unless someone turns it off. */ recordVideo: boolean;
  /** Owners may open a record to anyone with a link. */ publicLinks: boolean;
};
export const ENGINES = { elevenlabs: "ElevenLabs Scribe v3", cloudflare: "Deepgram Nova-3" } as const;
export type SpeechEngine = keyof typeof ENGINES;
/** `accounts` is false with a shared password, where nobody can be told apart. */
export type Session = {
  signedIn: boolean;
  missing: string[];
  summaries: boolean;
  aiFeatures?: Record<import("./aiSettings").LanguageFeature, boolean>;
  /** Live transcription can use a separate connection. */
  liveSpeech?: boolean;
  speechModel?: string;
  /** What the AI features run on. null until someone signs in. */ model: string | null;
  /** The engine for completed recordings, video links and vocabulary. */ speech: SpeechEngine;
  /** The server can send emails. */ mail: boolean;
  /** The calendars the server has an app for. Empty without personal accounts. */ calendars: CalendarProvider[];
  access: boolean;
  accounts: boolean;
  /** May change the workspace settings. */ admin: boolean;
  /** ADMIN_EMAIL is set. Without it every account counts as an admin. */ firstAdmin: boolean;
  me: (Person & { settings: UserSettings }) | null;
  workspace: WorkspaceSettings | null;
};
