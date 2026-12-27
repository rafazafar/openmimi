export const kinds = [
  "action",
  "deadline",
  "decision",
  "question",
  "person",
  "term",
  "risk",
  "scope",
  "overview",
] as const;
export type Kind = (typeof kinds)[number];
export type Fact = {
  kind: Kind;
  title: string;
  detail: string;
  owner: string;
  due: string;
  status: "open" | "resolved" | "proposed";
  progress?: "waiting" | "blocked";
  aliases?: string[];
  pronunciation?: string;
};
export type Evidence = { recordedAt?: number; meeting: string; name: string; start: number; quote: string };
export type Version = Fact & { at: number; source: Evidence | null };
export type Entry = Version & {
  id: string;
  history: Version[];
  /** Only two incompatible claims with no superseding decision require review. */
  pending?: Version;
  /** A tentative alternative never displaces an agreed value. */
  proposal?: Version;
  pausedAt?: number;
  deferredUntil?: string;
  locked: boolean;
  dismissed: boolean;
  confirmed: boolean;
};
export type Knowledge = {
  rev: number;
  auto: boolean;
  running: boolean;
  error: string | null;
  total: number;
  processed: number;
  entries: Entry[];
  runs: {
    at: number;
    model: string;
    prompt: string;
    ms: number;
    input: number;
    output: number;
    changes: number;
    failed: boolean;
  }[];
};
export type Command =
  | { op: "auto"; enabled: boolean }
  | { op: "update" | "rebuild" | "stop" }
  | { op: "save"; id?: string; fact: Fact }
  | { op: "defer"; id: string; until: string }
  | {
      op: "pause" | "resume" | "dismiss" | "restore" | "confirm" | "accept" | "reject" | "lock" | "unlock";
      id: string;
    };

export type KnowledgeHit = {
  id: string;
  projectId: string;
  projectName: string;
  kind: Kind;
  title: string;
  detail: string;
  owner: string;
  due: string;
  status: Entry["status"];
  at: number;
};
