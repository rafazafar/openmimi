import type { CalendarProvider } from "./calendar";
import type { Insight } from "./insights";
import type { Written } from "./languages";
import type { Summary } from "./minutes";
import type { Notes } from "./notes";
import type { TranslationState } from "./words";

export const LANGUAGES = { "ja+en": "Japanese + English", ja: "Japanese", en: "English", auto: "Detect automatically" } as const;
export type Language = keyof typeof LANGUAGES;
export const isLanguage = (v: unknown): v is Language => typeof v === "string" && Object.hasOwn(LANGUAGES, v);

export type Status = "uploading" | "transcribing" | "summarizing" | "ready" | "failed";
export const isWorking = (s: Status) => s === "transcribing" || s === "summarizing";

export type Segment = { idx: number; speaker: string; start: number; end: number; text: string };

/** What someone may do with a folder or record: 0 nothing, 1 view, 2 edit. */
export type Level = 0 | 1 | 2;
export const isLevel = (v: unknown): v is Level => v === 0 || v === 1 || v === 2;
/** Shared by folders and records. `level` is what the person asking may do, `everyone` what the whole workspace may do. */
export type Access = { ownerId: string | null; level: Level; everyone: Level; starred: boolean; /** Given to the person asking, by name. */ given: boolean };

export type Folder = Access & { id: string; name: string; parentId: string | null; createdAt: number; /** The latest change to it or to anything in it that this person can open. */ updatedAt: number; /** Nothing is above it, which makes it a project. `parentId` cannot tell: it is also null for a folder shared out of a project this person cannot open. */ root: boolean };
type Nested = { id: string; parentId: string | null };
export const MAX_FOLDER_DEPTH = 8;
/** The folder and everything it sits in, outermost first. */
export function folderPath<F extends Nested>(folders: F[], id: string | null): F[] {
  const out: F[] = [];
  for (let f = folders.find((x) => x.id === id); f && !out.includes(f); f = folders.find((x) => x.id === f!.parentId)) out.unshift(f);
  return out;
}
/** Levels a folder takes up, counting its deepest subfolder. */
export const folderHeight = (folders: Nested[], id: string): number => 1 + Math.max(0, ...folders.filter((f) => f.parentId === id).map((f) => folderHeight(folders, f.id)));

export type Usage = { meetings: number; seconds: number; bytes: number };

/** The lists in the library that are not folders. */
export const VIEWS = ["recent", "starred", "mine", "shared", "trash"] as const;
export type View = (typeof VIEWS)[number];

export type MeetingListItem = Access & {
  id: string; name: string; status: Status; duration: number | null; createdAt: number;
  folderId: string | null; contentType: string; language: Language;
  /** A public link opens it right now. */
  isPublic: boolean;
  /** When it was moved to the trash. */
  deletedAt: number | null;
  /** Where the search text was found, when searching. */
  match: string | null;
};
export type Meeting = Omit<MeetingListItem, "match"> & {
  error: string | null; /** The link it was made from. */ link: string | null; /** Its file is here. A meeting without a link or a stored file is text only. */ stored: boolean; importedTranscript?: boolean; timed?: boolean;
  versions?: import("./summaryVersions").Versions; summary: Summary | null; /** Which version of the minutes this is. */ rev: number; /** Someone changed them by hand. */ edited: boolean; template: string | null; minutesLanguage: string | null;
  speakers: Record<string, string>; segments: Segment[]; /** What the AI noticed. null: not asked yet. */ insights: Insight[] | null; notes: Notes; translations: TranslationState[];
};
export type Person = { id: string; name: string; email: string | null; /** Changes with every new picture. null: none. */ picture: number | null };
export const ROLES = ["admin", "member"] as const;
/** Admins change the workspace settings and everybody's role. */
export type Role = (typeof ROLES)[number];
export type Member = Person & { role: Role; /** Named in ADMIN_EMAIL, so the role cannot be changed here. */ fixed: boolean; joined: number; records: number };
/** Choices that follow a person to every browser. */
export type UserSettings = { /** The language minutes are written in. Missing: the language of the meeting. */ minutesLanguage?: Written; /** Ids of favourite templates. */ favorites?: string[]; /** Shows the words while recording. */ live?: boolean; /** Emails to get. Missing: yes. */ mailReady?: boolean; mailShared?: boolean; mailComments?: boolean; /** Missing: English. */ mailLanguage?: "en" | "ja" };
export type WorkspaceSettings = { name: string; /** When the logo was uploaded. */ logo: number | null; /** Who can open new records: only the person who made them, or everyone. */ newRecords: "private" | "everyone"; /** Online meetings are recorded with picture unless someone turns it off. */ recordVideo: boolean; /** Owners may open a record to anyone with a link. */ publicLinks: boolean };
export const LINK_DAYS = [7, 30, 90] as const;
/** Opens one record without signing in. */
export type PublicLink = { path: string; transcript: boolean; /** The minutes. */ notes: boolean; /** The recording can be played too. */ media: boolean; expiresAt: number | null; /** It asks for a password. */ locked: boolean };
export type LinkChange = { transcript?: boolean; notes?: boolean; media?: boolean; /** null: it never expires. */ days?: number | null; /** null: none. */ password?: string | null };
/** What someone with a public link gets. Whatever the owner did not share is empty. */
export type SharedRecord = { locked: true } | { locked: false; name: string; /** The workspace it comes from. */ by: string; createdAt: number; duration: number | null; contentType: string; transcript: boolean; notes: boolean; segments: Segment[]; speakers: Record<string, string>; summary: Summary | null; /** The recording can be played from here, or else from another site. */ stored: boolean; timed?: boolean; embed: { site: "youtube" | "tiktok"; video: string } | null };
export const ENGINES = { elevenlabs: "ElevenLabs Scribe v3", cloudflare: "Deepgram Nova-3" } as const;
export type SpeechEngine = keyof typeof ENGINES;
/** `accounts` is false with a shared password, where nobody can be told apart. */
export type Session = { signedIn: boolean; missing: string[]; summaries: boolean; /** What the AI features run on. null until someone signs in. */ model: string | null; /** Who transcribes. Only ElevenLabs reads video pages, My Vocabulary and live sound. */ speech: SpeechEngine; /** The server can send emails. */ mail: boolean; /** The calendars the server has an app for. Empty without personal accounts. */ calendars: CalendarProvider[]; access: boolean; accounts: boolean; /** May change the workspace settings. */ admin: boolean; /** ADMIN_EMAIL is set. Without it every account counts as an admin. */ firstAdmin: boolean; me: (Person & { settings: UserSettings }) | null; workspace: WorkspaceSettings | null };
/** Who can open one folder or record. `inherited` people get in through a folder above it. */
export type Sharing = { everyone: Level; /** The most `everyone` can have here, because of the folders above. */ ceiling: Level; ownerId: string | null; people: { id: string; level: Level; inherited: boolean }[] };

export type UploadedPart = { partNumber: number; etag: string };
export const PART_SIZE = 8 * 1024 * 1024;
export const MAX_SIZE = 4 * 1024 ** 3;
