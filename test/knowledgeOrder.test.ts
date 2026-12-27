import { expect, test } from "vitest";
import type { Entry } from "../shared/knowledge";
import { activityDate, DAY_MS, dayStart, knowledgeOrder, olderEntry } from "../src/knowledgeOrder";

const now = new Date(2026, 11, 15, 12).getTime();
const today = dayStart(new Date(now));
const date = (offset: number) => new Date(today + offset * DAY_MS).toISOString().slice(0, 10);
function entry(title: string, daysAgo: number, extra: Partial<Entry> = {}): Entry {
  return {
    id: title,
    title,
    kind: "action",
    detail: "",
    owner: "",
    due: "",
    status: "open",
    source: { meeting: "m", name: "Review", recordedAt: now - daysAgo * DAY_MS, start: 0, quote: title },
    at: now,
    confirmed: false,
    locked: false,
    dismissed: false,
    history: [],
    ...extra,
  };
}

test("urgency separates live deadlines from old imports, tentative dates and disputed dates", () => {
  const items = [
    entry("old undated", 60),
    entry("tentative", 1, { status: "proposed", due: date(-7) }),
    entry("old overdue", 60, { due: date(-45) }),
    entry("new task", 2),
    entry("blocked", 20, { progress: "blocked" }),
    entry("due soon", 200, { due: date(3), progress: "waiting" }),
    entry("overdue", 15, { due: date(-1) }),
    entry("due today", 45, { due: date(0) }),
    entry("done", 1, { due: date(-5), status: "resolved" }),
    entry("disputed", 1, { due: date(-3), pending: entry("other", 0, { due: date(1) }) }),
    entry("risk", 29, { kind: "risk" }),
    entry("mentioned again", 150, { lastMentionedAt: now }),
  ];
  expect(items.toSorted(knowledgeOrder("urgency", today)).map((e) => e.title)).toEqual([
    "overdue",
    "due today",
    "due soon",
    "disputed",
    "blocked",
    "risk",
    "mentioned again",
    "new task",
    "old overdue",
    "tentative",
    "old undated",
    "done",
  ]);
  expect(
    items
      .toSorted(knowledgeOrder("deadline", today))
      .slice(0, 4)
      .map((e) => e.title),
  ).toEqual(["old overdue", "overdue", "due today", "due soon"]);
  expect(
    items
      .toSorted(knowledgeOrder("recent", today))
      .slice(0, 2)
      .map((e) => e.title),
  ).toEqual(["disputed", "mentioned again"]);
});

test("age uses local calendar days and protects recent updates, firm dates and reviewed items", () => {
  expect(olderEntry(entry("weekly", 13), today)).toBe(false);
  expect(olderEntry(entry("weekly", 14), today)).toBe(true);
  expect(olderEntry(entry("unsure", 14, { status: "proposed", due: date(1) }), today)).toBe(true);
  expect(olderEntry(entry("waiting", 29, { progress: "waiting" }), today)).toBe(false);
  expect(olderEntry(entry("blocked", 30, { progress: "blocked" }), today)).toBe(true);
  expect(olderEntry(entry("risk", 30, { kind: "risk" }), today)).toBe(true);
  for (const extra of [
    { source: null },
    { lastMentionedAt: now },
    { due: date(-80) },
    { kind: "decision" },
    { locked: true },
    { confirmed: true },
    { status: "resolved" },
    { pending: entry("conflict", 100) },
    { proposal: entry("new suggestion", 1, { status: "proposed" }) },
  ] satisfies Partial<Entry>[])
    expect(olderEntry(entry("protected", 120, extra), today)).toBe(false);
  const undated = entry("import", 100);
  delete undated.source!.recordedAt;
  expect(olderEntry(undated, today)).toBe(false);
  expect(activityDate(undated)).toBe(0);
  expect(activityDate(entry("manual", 0, { source: null }))).toBe(now);
});
