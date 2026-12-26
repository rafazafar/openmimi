import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { processSource, promptVersion } from "../worker/knowledge/engine.ts";
import { chat } from "../worker/knowledge/chat.ts";
import { projects, holdout } from "./projects.mjs";
import { advance, fixtureAnswer, score, summary } from "./score.mjs";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    live: { type: "boolean" },
    model: { type: "string", multiple: true },
    effort: { type: "string" },
    suite: { type: "string", default: "dev" },
    repeat: { type: "string", default: "1" },
    limit: { type: "string" },
    out: { type: "string" },
    compare: { type: "boolean" },
    prices: { type: "string" },
    prompt: { type: "string" },
  },
});
if (args.compare) {
  if (positionals.length !== 2) throw Error("Supply two JSON reports.");
  const [a, b] = positionals.map((path) => JSON.parse(readFileSync(path, "utf8")));
  if ([a, b].some((r) => r.summary.failures || r.rows.length !== r.planned))
    throw Error("Cannot compare incomplete runs.");
  if (a.rows.length !== b.rows.length || a.rows.some((r, i) => r.id !== b.rows[i].id))
    throw Error("Reports must cover the same cases.");
  console.table([a, b].map((r) => ({ model: r.model, effort: r.effort, prompt: r.prompt, ...r.summary })));
  console.table(
    b.rows.flatMap((r, i) => {
      const before = a.rows[i].errors.length,
        after = r.errors.length;
      return before === after ? [] : [{ case: r.id, before, after }];
    }),
  );
  process.exit(0);
}
if (positionals.length) throw Error("Unexpected arguments");
const suites = {
  all: Object.keys(projects),
  dev: Object.keys(projects).filter((k) => !holdout.includes(k)),
  holdout,
  extraction: ["software", "site", "japanese", "bilingual"],
  reconciliation: ["software", "japanese", "bilingual"],
};
const list = Object.hasOwn(suites, args.suite) ? suites[args.suite] : [args.suite];
// Isolated extraction cases must be understandable without prior turns.
const standalone = {
  software: [1, 5, 6, 8, 9, 10],
  japanese: [1, 4, 5, 6, 7, 8, 9, 10],
  site: [1, 2, 3, 4, 5, 9],
  bilingual: [1, 2, 3, 6, 7],
};
const selected = (name) =>
  args.suite === "extraction"
    ? projects[name].filter((_, i) => standalone[name].includes(i + 1))
    : projects[name];
const repeat = Number(args.repeat),
  limit = Number(args.limit ?? Number.MAX_SAFE_INTEGER);
if (
  !list.every((k) => Object.hasOwn(projects, k)) ||
  ![repeat, limit].every((n) => Number.isSafeInteger(n) && n > 0)
)
  throw Error("Unknown suite or invalid count");
if (args.live && !args.model?.length) throw Error("Select an explicit --model for live inference");
if (!args.live && args.model) throw Error("Add --live to contact a provider");
const secret = (s) =>
  execFileSync("/usr/bin/security", ["find-generic-password", "-s", "openmimi-omniroute-" + s, "-w"], {
    encoding: "utf8",
  }).trim();
function credentials() {
  const url = process.env.KNOWLEDGE_BASE_URL,
    key = process.env.KNOWLEDGE_API_KEY;
  if (url && key) return { url, key };
  if (url || key) throw Error("Set both KNOWLEDGE_BASE_URL and KNOWLEDGE_API_KEY");
  return { url: secret("url"), key: secret("key") };
}
const settings = args.live ? credentials() : null;
const prices = args.prices ? JSON.parse(readFileSync(args.prices, "utf8")) : {};
const variant = args.prompt ? JSON.parse(readFileSync(args.prompt, "utf8")) : null;
if (variant && (!variant.version || !variant.instructions)) throw Error("Supply a version and instructions");
const dir = args.out ?? "evals/reports/" + Date.now();
mkdirSync(dir, { recursive: true });
for (const model of args.model ?? ["offline-fixture"]) {
  const started = performance.now(),
    rows = [],
    prompt = variant?.version ?? promptVersion;
  const report =
    dir + "/" + (model + (args.effort ? "-" + args.effort : "")).replace(/[^a-zA-Z0-9._-]/g, "_") + ".json";
  const price = prices[model];
  passes: for (let pass = 1; pass <= repeat; pass++)
    for (const name of list) {
      const state = new Map(),
        gold = new Map();
      let step = 0;
      for (const { lines, expected } of selected(name)) {
        if (step >= limit) break;
        step++;
        if (args.suite === "extraction") {
          state.clear();
          gold.clear();
        }
        const id = name + "/" + (args.suite === "extraction" ? standalone[name][step - 1] : step);
        const source = { id, name, created: Date.UTC(2026, 11, 10 + step), revision: 1 };
        const transcript = lines.map((text, idx) => ({
          text,
          idx,
          start: idx * 10,
          speaker: "Speaker " + idx,
        }));
        const meter = { input: 0, output: 0 },
          start = performance.now();
        const generate = settings
          ? chat({ ...settings, model, effort: args.effort }, meter)
          : (request) => fixtureAnswer(request, expected);
        let changes = [],
          failure = null;
        const candidate = structuredClone(state);
        try {
          changes = await processSource(
            candidate,
            source,
            transcript,
            (request) => generate(variant ? { ...request, instructions: variant.instructions } : request),
            "",
            source.created,
          );
          state.clear();
          for (const [key, value] of candidate) state.set(key, value);
        } catch (e) {
          failure =
            /^(Invalid fact|Invalid changes|Unknown reference|Provider returned HTTP \d+(?: \(subscription\))?|Incomplete response)$/.test(
              e.message,
            )
              ? e.message
              : e.name;
        }
        advance(gold, expected);
        const result = score(expected, changes, gold, state, source);
        if (failure) {
          result.errors = [["request", failure]];
          result.checks = [];
        }
        rows.push({
          id: id + "/" + pass,
          project: name,
          step,
          pass,
          ms: Math.round(performance.now() - start),
          ...meter,
          costUSD: price ? (meter.input * price.input + meter.output * price.output) / 1e6 : null,
          ...result,
          failure,
          changes,
          labels: expected,
          lines,
        });
        if (failure && /HTTP (401|403|429)/.test(failure)) break passes;
        if (failure && settings) break;
      }
    }
  const byProject = Object.fromEntries(
    list.map((name) => [name, summary(rows.filter((r) => r.project === name))]),
  );
  const byKind = {};
  for (const kind of new Set(rows.flatMap((r) => r.checks.map((c) => c.kind)))) {
    const checks = rows.flatMap((r) => r.checks).filter((c) => c.kind === kind);
    byKind[kind] = {
      expected: checks.length,
      actual: rows
        .filter((r) => !r.failure)
        .flatMap((r) => r.changes)
        .filter((c) => c.value.kind === kind).length,
      correct: checks.filter((c) => c.fields).length,
      cited: checks.filter((c) => c.citation).length,
    };
  }
  const total = { ...summary(rows), elapsedMs: Math.round(performance.now() - started) };
  const planned = list.reduce((n, k) => n + Math.min(limit, selected(k).length), 0) * repeat;
  const checkpoints = rows
    .filter((r) => !r.failure && [1, 5, 10, 20, 50].includes(r.step))
    .map(({ id, correct, records, extra }) => ({ id, correct, records, extra }));
  const inconsistent =
    repeat === 1
      ? null
      : rows.filter(
          (r) =>
            r.pass === 1 &&
            rows.some(
              (x) =>
                x.project === r.project &&
                x.step === r.step &&
                JSON.stringify(x.changes) !== JSON.stringify(r.changes),
            ),
        ).length;
  writeFileSync(
    report,
    JSON.stringify(
      {
        model,
        prompt,
        effort: args.effort,
        planned,
        summary: total,
        byProject,
        byKind,
        checkpoints,
        inconsistent,
        rows,
      },
      null,
      2,
    ),
  );
  console.log(model, prompt, report);
  console.table(byProject);
  for (const error of new Set(rows.map((r) => r.failure).filter(Boolean))) console.error(error);
  console.log(total);
  if (total.failures || rows.length < planned || (!args.live && total.clean !== rows.length))
    process.exitCode = 1;
}
