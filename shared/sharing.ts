import type { Summary } from "./minutes";
import type { Segment } from "./meetings";
export const LINK_DAYS = [7, 30, 90] as const;
/** Opens one record without signing in. */
export type PublicLink = {
  path: string;
  transcript: boolean;
  /** The minutes. */ notes: boolean;
  /** The recording can be played too. */ media: boolean;
  expiresAt: number | null;
  /** It asks for a password. */ locked: boolean;
};
export type LinkChange = {
  transcript?: boolean;
  notes?: boolean;
  media?: boolean;
  /** null: it never expires. */ days?: number | null;
  /** null: none. */ password?: string | null;
};
/** What someone with a public link gets. Whatever the owner did not share is empty. */
export type SharedRecord =
  | { locked: true }
  | {
      locked: false;
      name: string;
      /** The workspace it comes from. */ by: string;
      createdAt: number;
      duration: number | null;
      contentType: string;
      transcript: boolean;
      notes: boolean;
      segments: Segment[];
      speakers: Record<string, string>;
      summary: Summary | null;
      /** The recording can be played from here, or else from another site. */ stored: boolean;
      timed?: boolean;
      embed: { site: "youtube" | "tiktok"; video: string } | null;
    };
