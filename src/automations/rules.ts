import type { Flow, Sweep } from "../../shared/rules";
import { T } from "../prefs";
import type { IconName } from "../ui";

export const span = (days: number) =>
  days === 365 ? T("1 year", "1年") : days === 730 ? T("2 years", "2年") : T(`${days} days`, `${days}日`);

export type Act = "minutes" | "folder" | "translate" | "webhook";
export const ACTS: Act[] = ["minutes", "folder", "translate", "webhook"],
  ACT_ICON = {
    minutes: "spark",
    folder: "folderMove",
    translate: "translate",
    webhook: "send",
  } as const satisfies Record<Act, IconName>;
export const does = (b: Flow, a: Act) => (a === "minutes" ? b.minutes : Boolean(b[a]));
export const actName = (a: Act) =>
  ({
    minutes: T("Generate minutes", "議事録を生成"),
    folder: T("Move to project or folder", "プロジェクト・フォルダに移動"),
    translate: T("Translate transcript", "文字起こしを翻訳"),
    webhook: T("Send recap to webhook", "Webhook に要約を送信"),
  })[a];
/** What sets a rule off, then what it does. */
export const signs = (b: Flow | Sweep): IconName[] =>
  b.kind === "sweep"
    ? ["clock", "trash"]
    : [b.inside ? "folder" : "text", ...ACTS.filter((a) => does(b, a)).map((a) => ACT_ICON[a])];

export type Choice = readonly [string, string];
export function withLost(list: Choice[], id: string | null, gone: string) {
  return id && !list.some(([x]) => x === id) ? [...list, [id, gone] as const] : list;
}

export type Save = (name: string, body: Flow | Sweep, enabled?: boolean) => Promise<boolean>;
