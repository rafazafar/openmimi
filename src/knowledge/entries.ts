import type { Command, Entry, Fact, Kind } from "../../shared/knowledge";
import { daysUntil, hasDeadline } from "../knowledgeOrder";
import { T } from "../prefs";
import type { IconName } from "../ui";

export const dateLabel = (due: string) =>
  new Date(due + "T00:00:00Z").toLocaleDateString(T("en-US", "ja-JP"), {
    dateStyle: "medium",
    timeZone: "UTC",
  });
export const isReference = (kind: Kind) => kind === "person" || kind === "term";
export const parked = (entry: Entry, today: number) =>
  entry.pausedAt !== undefined || (!!entry.deferredUntil && Date.parse(entry.deferredUntil) > today);
export const relativeDate = (due: string, today: number) => {
  const days = daysUntil(due, today);
  if (days < 0) return T(`${-days} ${days === -1 ? "day" : "days"} overdue`, `${-days} 日超過`);
  if (days === 0) return T("Today", "今日");
  if (days === 1) return T("Tomorrow", "明日");
  if (days > 7) {
    const date = new Date(due + "T00:00:00Z");
    return date.toLocaleDateString(T("en-US", "ja-JP"), {
      month: "short",
      day: "numeric",
      year: date.getUTCFullYear() === new Date(today).getUTCFullYear() ? undefined : "numeric",
      timeZone: "UTC",
    });
  }
  return T(`In ${days} days`, `${days} 日後`);
};
const nameKey = (name: string) => name.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
export function ownerLookup(entries: Entry[]) {
  const full = new Map<string, Entry | null>(),
    other = new Map<string, Entry | null>();
  const add = (index: Map<string, Entry | null>, name: string, person: Entry) => {
    const key = nameKey(name);
    if (!key) return;
    const existing = index.get(key);
    index.set(key, existing === undefined || existing === person ? person : null);
  };
  for (const entry of entries) {
    if (entry.kind !== "person") continue;
    add(full, entry.title, entry);
    const [first, ...rest] = nameKey(entry.title).split(" ");
    if (first && rest.length) add(other, first, entry);
    for (const alias of entry.aliases ?? []) add(other, alias, entry);
  }
  return (owner: string) => {
    const key = nameKey(owner);
    const match = full.has(key) ? full.get(key) : other.get(key);
    return match === null ? undefined : (match?.title ?? owner);
  };
}
export const workStates = ["overdue", "soon", "active", "waiting", "tentative", "blocked", "done"] as const;
export type WorkState = (typeof workStates)[number];
export type WorkFilter = WorkState | "risk";
export const WORK_STYLE: Record<WorkFilter, { label: [string, string]; icon: IconName }> = {
  overdue: { label: ["Overdue", "期限超過"], icon: "alert" },
  soon: { label: ["Due soon", "期限間近"], icon: "clock" },
  active: { label: ["Active", "対応中"], icon: "target" },
  waiting: { label: ["Waiting", "待機中"], icon: "pause" },
  tentative: { label: ["Tentative", "未確定"], icon: "clock" },
  blocked: { label: ["Blocked", "対応不可"], icon: "stop" },
  risk: { label: ["Risks", "リスク"], icon: "alert" },
  done: { label: ["Done", "完了"], icon: "check" },
};
export const workState = (entry: Entry, today: number): WorkState => {
  const pending = entry.pending?.status === "proposed" ? undefined : entry.pending;
  if (entry.status === "resolved" && !pending) return "done";
  if (entry.status === "proposed") return "tentative";
  if (entry.progress && (!pending || pending.progress === entry.progress)) return entry.progress;
  if (entry.due && (!pending || pending.due === entry.due)) {
    const days = daysUntil(entry.due, today);
    if (days < 0) return "overdue";
    if (days <= 3) return "soon";
  }
  return "active";
};
export const workMatches = (entry: Entry, state: WorkState, today: number) => {
  const current = workState(entry, today);
  if (state === "overdue" || state === "soon") {
    if (!hasDeadline(entry) || current === "done") return false;
    const days = daysUntil(entry.due, today);
    return state === "overdue" ? days < 0 : days >= 0 && days <= 3;
  }
  return current === state;
};
export const changeTime = (entry: Entry) =>
  Math.max(entry.at, entry.pending?.at ?? 0, entry.proposal?.at ?? 0, entry.lastMentionedAt ?? 0);

export type Change = (command: Command) => Promise<void>;

export function describeDifference(current: Fact, other: Fact) {
  if (current.due !== other.due)
    return {
      label: T("Different dates in the records", "記録によって期限が異なります"),
      field: "due",
      current: current.due ? dateLabel(current.due) : T("No date", "期限なし"),
      other: other.due ? dateLabel(other.due) : T("No date", "期限なし"),
    };
  if (current.owner !== other.owner)
    return {
      label: T("Different owners in the records", "記録によって担当者が異なります"),
      field: "owner",
      current: current.owner || T("No owner", "担当者なし"),
      other: other.owner || T("No owner", "担当者なし"),
    };
  if (current.status !== other.status) {
    const status = (value: Fact["status"]) =>
      value === "resolved"
        ? T("Resolved", "解決済み")
        : value === "proposed"
          ? T("Tentative", "未確定")
          : T("Open", "未完了");
    return {
      label: T("Different statuses in the records", "記録によって状態が異なります"),
      field: "status",
      current: status(current.status),
      other: status(other.status),
    };
  }
  return {
    label:
      current.title === other.title
        ? T("Different details in the records", "記録によって詳細が異なります")
        : T("Records disagree", "記録の内容が一致しません"),
    field: "title",
    current: current.title === other.title ? "" : current.title,
    other: current.title === other.title ? "" : other.title,
  };
}

export const tentative = (e: Entry) => e.status === "proposed";
export const complete = (e: Entry) =>
  e.status === "resolved" && !e.pending && ["action", "deadline", "question", "risk"].includes(e.kind);
