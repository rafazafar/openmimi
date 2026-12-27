import type { Written } from "./languages";
import type { Language } from "./meetings";

/** Sorts and prepares a record as soon as its transcript is there, or, with `inside`, once it is in that folder. Every condition that is set must hold; every action that is set runs. */
export type Flow = {
  kind: "flow";
  /** Only records that arrive in this folder, new or moved, whoever made them. null: new records of the person who made the rule. */ inside:
    string | null;
  /** Any of these, in the file name or the transcript. Empty: no such condition. */ words: string[];
  media: "any" | "audio" | "video";
  spoken: Language | null;
  folder: string | null;
  /** Generate minutes, with the template and language below. null there: automatic. */ minutes: boolean;
  template: string | null;
  minutesLanguage: Written | null;
  translate: Written | null;
  /** Optional HTTPS webhook URL (Slack, Discord, or custom) called when the meeting finishes. */
  webhook?: string | null;
};
/** Clears out old records once a day: into the trash, or out of it for good. */
export type Sweep = {
  kind: "sweep";
  what: "records" | "trash";
  days: number;
  /** Only here and in the folders inside. null: everywhere. */ folder: string | null;
};
export type Rule<B extends Flow | Sweep = Flow | Sweep> = {
  id: string;
  name: string;
  enabled: boolean;
  createdAt: number;
  body: B;
};

export const MAX_RULES = 50,
  MAX_RULE_WORDS = 20,
  MAX_WEBHOOK_URL = 500;
export const SWEEP_DAYS = [7, 30, 60, 90, 180, 365, 730] as const;

const PRIVATE_HOST =
  /^(localhost|127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|\[f[cd]|\[fe80:)/i;

/** Accepts only public HTTPS webhook URLs so automation rules cannot probe local or private networks. */
export function safeWebhook(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_WEBHOOK_URL) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if (
      !host ||
      !host.includes(".") ||
      PRIVATE_HOST.test(host) ||
      /\.(local|internal|localhost)$/i.test(host)
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

export const acts = (f: Flow) => Boolean(f.folder || f.minutes || f.translate || f.webhook);

export function matches(
  f: Flow,
  m: { filename: string; contentType: string; language: Language; text: string },
): boolean {
  const said = `${m.filename}\n${m.text}`.toLowerCase();
  return (
    (f.media === "any" || m.contentType.startsWith(f.media + "/")) &&
    (f.spoken === null || f.spoken === m.language) &&
    (!f.words.length || f.words.some((w) => said.includes(w.toLowerCase())))
  );
}
