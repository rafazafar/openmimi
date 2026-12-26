export const PERIODS = [7, 30, 90, 365] as const;
export type Period = (typeof PERIODS)[number];
export type AiKind = "minutes" | "ask" | "translate" | "insights" | "knowledge";
/** `day` counts days since 1970 where the person asking lives. Days without records are left out. */
export type Analytics = {
  today: number;
  /** How many people have an account. */ people: number;
  /** The person asking, or everybody when an admin asks. Empty without accounts. */ members: {
    id: string;
    records: number;
    seconds: number;
    joined: number;
  }[];
  days: { day: number; records: number; seconds: number }[];
  ai: { kind: AiKind; requests: number; tokens: number }[];
};
