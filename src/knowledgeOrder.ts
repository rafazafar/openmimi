import { canPauseEntry, type Entry, type Version } from "../shared/knowledge";

export type KnowledgeSort = "urgency" | "recent" | "deadline";
export const DAY_MS = 86_400_000;
export const dayStart = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
export const daysUntil = (due: string, today: number) => (Date.parse(due) - today) / DAY_MS;
export const isWork = (kind: Entry["kind"]) => kind === "action" || kind === "deadline";
export const conflict = (e: Entry) => Boolean(e.pending && e.pending.status !== "proposed");
export const hasDeadline = (e: Entry) =>
  !!e.due && e.status !== "proposed" && (!conflict(e) || e.pending?.due === e.due);

// Processing time can be the same for years of imported meetings. Use an edit's
// own timestamp only when a person supplied the entry without a meeting.
const versionDate = (v?: Version) => (v?.source ? (v.source.recordedAt ?? 0) : (v?.at ?? 0));
export const activityDate = (e: Entry) =>
  Math.max(versionDate(e), e.lastMentionedAt ?? 0, versionDate(e.proposal), versionDate(e.pending));

function age(e: Entry, today: number) {
  const date = activityDate(e);
  return date ? (today - dayStart(new Date(date))) / DAY_MS : undefined;
}

// Only the presentation changes as entries age. Editors choose what to pause.
export function olderEntry(e: Entry, today: number) {
  if (!canPauseEntry(e) || !e.source?.recordedAt || e.locked || e.confirmed || hasDeadline(e)) return false;
  if (e.status !== "proposed" && !isWork(e.kind) && e.kind !== "question" && e.kind !== "risk") return false;
  return (age(e, today) ?? 0) >= (e.progress || e.kind === "risk" ? 30 : 14);
}

const dueIn = (e: Entry, today: number) =>
  isWork(e.kind) && hasDeadline(e) && e.status !== "resolved" ? daysUntil(e.due, today) : undefined;

function priority(e: Entry, today: number, days: number | undefined) {
  if (e.status === "resolved" && !conflict(e)) return 10;
  if (olderEntry(e, today)) return 9;
  // Keep an old, unconfirmed backlog behind live work, even when the import
  // contains many missed dates. The Overdue filter still lists all of them.
  if (days !== undefined && days < -14 && (age(e, today) ?? Infinity) >= 14) return 7;
  if (days !== undefined && days < 0) return 0;
  if (days !== undefined && days <= 3) return 1;
  if (conflict(e) || e.progress === "blocked") return 2;
  if (e.kind === "risk" && e.status !== "proposed") return 3;
  if (days !== undefined && days <= 7) return 4;
  if (e.status === "proposed") return 8;
  if (days !== undefined || e.progress === "waiting") return 6;
  if (isWork(e.kind) || e.kind === "question") return 5;
  return 8;
}

export function knowledgeOrder(sort: KnowledgeSort, today: number) {
  const ranks = new WeakMap<Entry, number[]>();
  function rank(e: Entry) {
    const cached = ranks.get(e);
    if (cached) return cached;
    const recent = -activityDate(e);
    const days = dueIn(e, today);
    const value =
      sort === "recent"
        ? [recent]
        : sort === "deadline"
          ? [days ?? Infinity, recent]
          : [priority(e, today, days), days === undefined ? Infinity : Math.abs(days), recent];
    ranks.set(e, value);
    return value;
  }
  return (a: Entry, b: Entry) => {
    const left = rank(a),
      right = rank(b);
    for (let i = 0; i < left.length; i++) {
      if (left[i] !== right[i]) return left[i]! - right[i]!;
    }
    return 0;
  };
}
