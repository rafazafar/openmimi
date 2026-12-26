import assert from "node:assert/strict";
import test from "node:test";
import { projects } from "./projects.mjs";
import { advance, score, summary } from "./score.mjs";
import { factOf } from "../worker/knowledge/engine.ts";
const expected = projects.software[0].expected;
const source = { id: "first" };
const correct = { ...factOf(expected[0]), source: { meeting: source.id, start: 10 } };
const gold = new Map();
advance(gold, expected);
const check = (changes, entries = changes) =>
  score(
    expected,
    changes.map((value) => ({ value })),
    gold,
    new Map(entries.map((e, i) => [i, e])),
    source,
  );

test("incorrect fields, missing evidence, extra commitments and lost state score independently", () => {
  const good = check([correct]);
  assert.equal(summary([good]).recall, 1);
  assert.equal(summary([good]).evidenceRecall, 1);
  assert.equal(check([{ ...correct, owner: "Wrong" }]).matched, 0);
  assert.equal(check([{ ...correct, source: { meeting: "another", start: 10 } }]).cited, 0);
  assert.equal(check([correct, { ...correct, title: "Invented" }]).unsupported, 1);
  assert.equal(check([correct], []).correct, 0);
  assert.equal(check([correct, correct]).extra, 1);
  assert.equal(summary([check([])]).precision, null);
});
test("a tentative date stays separate without requiring review", () => {
  const pending = projects.software[1].expected;
  const next = structuredClone(gold);
  advance(next, pending);
  const value = { ...factOf(pending[0]), source: correct.source };
  const grade = (entry) => score(pending, [{ value }], next, new Map([["k", entry]]), source);
  assert.equal(grade({ ...correct, proposal: value }).correct, 1);
  assert.equal(grade(value).correct, 0);
  assert.equal(grade(correct).correct, 0);
});
test("a denied request cannot count as a model prediction", () => {
  const s = summary([{ ...check([]), failure: "Provider returned HTTP 403" }]);
  assert.equal(s.failures, 1);
  assert.equal(s.recall, null);
  assert.equal(s.stateAccuracy, null);
});
test("only a matching contradiction counts as a correct alert", () => {
  const [first, second] = projects.conflicts;
  const next = new Map();
  advance(next, first.expected);
  advance(next, second.expected);
  const entry = factOf(first.expected[0]);
  const pending = { ...factOf(second.expected[0]), source: correct.source };
  const grade = (item, labels = second.expected) =>
    score(labels, [], next, new Map([["launch", item]]), source);
  assert.equal(grade(entry).correctAlerts, 0);
  assert.equal(grade({ ...entry, pending }).correctAlerts, 1);
  const unrelated = grade({ ...entry, pending }, []);
  assert.equal(unrelated.alerts, 1);
  assert.equal(unrelated.correctAlerts, 0);
  assert.equal(grade({ ...entry, pending: { ...pending, due: "2027-03-05" } }).correctAlerts, 0);
});
test("completion time includes failed requests and reports the nearest rank P95", () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    ...check([correct]),
    ms: 20 - i,
    failure: i === 0 ? "TimeoutError" : null,
  }));
  const result = summary(rows);
  assert.equal(result.totalMs, 210);
  assert.equal(result.medianMs, 10.5);
  assert.equal(result.p95ms, 19);
});
