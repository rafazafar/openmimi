import { factOf } from "../worker/knowledge/engine.ts";
const sameSubject = (label, item) =>
  label.kind === item.kind && new RegExp(label.match, "iu").test(item.title + " " + item.detail);
const sameFields = (label, item) =>
  ["owner", "due", "status", "progress", "pronunciation"].every((k) => label[k] === item[k]) &&
  JSON.stringify(label.aliases ?? []) === JSON.stringify(item.aliases ?? []) &&
  (!label.contains || new RegExp(label.contains, "iu").test(item.title + " " + item.detail));
const ratio = (a, b) => (b ? Number((a / b).toFixed(4)) : null);

// A proposal stays separate until a decision. Only contradictory facts need review.
export function advance(gold, expected) {
  for (const item of expected) {
    const k = item.kind + ":" + (item.revises ?? item.title);
    const old = gold.get(k);
    if (old && item.relation === "conflict") old.pending = item;
    else if (old && item.status === "proposed") old.proposal = item;
    else gold.set(k, { current: item });
  }
}
export function fixtureAnswer(request, expected) {
  const { existing } = JSON.parse(request.input);
  return {
    changes: expected.map((label) => ({
      ...factOf(label),
      relation: label.relation ?? "update",
      target: existing.find((f) => sameSubject(label, f))?.target ?? "",
      segment: label.segment,
    })),
  };
}
export function score(expected, changes, gold, state, source) {
  const items = changes.map((c) => c.value).filter((f) => f.kind !== "overview");
  const checks = [],
    used = new Set();
  let matched = 0,
    cited = 0,
    correct = 0;
  const errors = [];
  for (const label of expected) {
    const item = items.find((f) => !used.has(f) && sameSubject(label, f));
    if (item) used.add(item);
    const fields = !!item && sameFields(label, item);
    const citation = !!item && item.source.meeting === source.id && item.source.start === label.segment * 10;
    if (fields) matched++;
    if (citation) cited++;
    if (!fields || !citation)
      errors.push([label.title, !item ? "missing" : !fields ? "wrong fields" : "wrong evidence"]);
    checks.push({ kind: label.kind, fields, citation });
  }
  for (const item of items) if (!used.has(item)) errors.push([item.title, "unexpected " + item.kind]);
  const entries = [...state.values()].filter((e) => e.kind !== "overview");
  const counted = new Set();
  for (const { current, pending, proposal } of gold.values()) {
    const entry = entries.find((e) => !counted.has(e) && sameSubject(current, e));
    if (entry) counted.add(entry);
    if (
      entry &&
      sameFields(current, entry) &&
      (proposal
        ? entry.proposal && sameSubject(proposal, entry.proposal) && sameFields(proposal, entry.proposal)
        : !entry.proposal) &&
      (pending
        ? entry.pending && sameSubject(pending, entry.pending) && sameFields(pending, entry.pending)
        : !entry.pending)
    )
      correct++;
    else errors.push([current.title, "incorrect accumulated state"]);
  }
  const extra = entries.length - counted.size;
  if (extra) errors.push(["project", extra + " extra entries"]);
  const unsupported = items.filter(
    (item) =>
      item.status !== "proposed" &&
      !expected.some((label) => sameSubject(label, item) && sameFields(label, item)),
  ).length;
  const wanted = expected.filter((l) => l.relation === "conflict");
  const alerts = entries.filter((e) => e.pending?.source?.meeting === source.id);
  const hits = wanted.filter((l) =>
    alerts.some((e) => sameSubject(l, e.pending) && sameFields(l, e.pending)),
  ).length;
  if (alerts.length > hits) errors.push(["review", "unnecessary review"]);
  if (wanted.length > hits) errors.push(["review", "missed conflict"]);
  return {
    alerts: alerts.length,
    correctAlerts: hits,
    conflicts: wanted.length,
    expected: expected.length,
    actual: items.length,
    matched,
    cited,
    correct,
    records: gold.size,
    extra,
    unsupported,
    errors,
    checks,
  };
}
export function summary(rows) {
  const scored = rows.filter((r) => !r.failure);
  const sum = (k, data = scored) => data.reduce((n, r) => n + r[k], 0);
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  return {
    meetings: rows.length,
    failures: rows.filter((r) => r.failure).length,
    clean: rows.filter((r) => !r.errors.length && !r.failure).length,
    precision: ratio(sum("matched"), sum("actual")),
    recall: ratio(sum("matched"), sum("expected")),
    evidenceRecall: ratio(sum("cited"), sum("expected")),
    stateAccuracy: ratio(sum("correct"), sum("records") + sum("extra")),
    unsupported: sum("unsupported"),
    input: sum("input", rows),
    output: sum("output", rows),
    alerts: sum("alerts"),
    correctAlerts: sum("correctAlerts"),
    conflicts: sum("conflicts"),
    totalMs: sum("ms", rows),
    medianMs: times.length
      ? (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2
      : null,
    p95ms: times[Math.ceil(times.length * 0.95) - 1],
    costUSD: rows.every((r) => r.costUSD !== null) ? sum("costUSD", rows) : null,
  };
}
