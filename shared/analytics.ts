export const PERIODS = [7, 30, 90, 365] as const;
export type Period = (typeof PERIODS)[number];
export type AiKind = "minutes" | "ask" | "translate" | "insights";
/** `day` counts days since 1970 where the person asking lives. Days without records are left out. */
export type Analytics = { today: number; days: { day: number; records: number; seconds: number }[]; ai: { kind: AiKind; requests: number; tokens: number }[] };
