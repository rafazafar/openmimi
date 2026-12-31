import type { ExportFormat } from "./transcript";
import type { Level } from "./library";
import type { Role, WorkspaceSettings } from "./accounts";

/** `map` is the mind map as a picture, `file` an attachment, `media` the recording itself. */
export type Copied = ExportFormat | "copy" | "map" | "file" | "media" | "mcp";
/** One thing that happened. `visit` is somebody without an account opening a public link. */
export type Happening =
  | { action: "view" | "visit" | "trash" | "restore" }
  | { action: "export"; format: Copied }
  | { action: "share"; /** null: everyone in the workspace. */ person: string | null; level: Level }
  | { action: "link"; state: "made" | "changed" | "removed" }
  | {
      action: "delete";
      /** Kept only when the whole workspace could see it. */ name: string | null;
      /** The folder was a project. */ project?: true;
    }
  | { action: "deleteMember" }
  | { action: "role"; role: Role }
  | { action: "transfer"; to: string; records: number; folders: number; kept: boolean }
  | { action: "assistant"; enabled: boolean }
  | { action: "setting"; key: keyof WorkspaceSettings; value: string | number | boolean | null };
export type Action = Happening["action"];
/** What a happening is about. A setting is about nothing in particular. */
export type Target = { kind: "meeting" | "folder" | "person"; id: string } | null;
/** `name` is null for something this admin may not open (`state` "hidden") and for something that is gone. */
export type Event = {
  id: number;
  at: number;
  userId: string | null;
  target:
    (NonNullable<Target> & { name: string | null; state: "open" | "trashed" | "hidden" | "gone" }) | null;
  what: Happening;
};

export const GROUPS = {
  view: ["view", "visit"],
  export: ["export"],
  share: ["share", "link"],
  delete: ["trash", "restore", "delete"],
  admin: ["role", "deleteMember", "transfer", "setting", "assistant"],
} as const satisfies Record<string, readonly Action[]>;
export type Group = keyof typeof GROUPS;
export const isGroup = (v: unknown): v is Group => typeof v === "string" && Object.hasOwn(GROUPS, v);
export const EVENTS_AT_ONCE = 500;
/** How long the log goes back. */
export const EVENT_DAYS = 365;
