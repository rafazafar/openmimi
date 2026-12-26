import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { meetings } from "./function-cases.mjs";
import { connect, identity, liveCase, recordCase } from "./function-api.mjs";
import { errorRate, scoreText, scoreTurns } from "./function-score.mjs";

const { values: options } = parseArgs({
  options: {
    feature: { type: "string", multiple: true },
    instance: { type: "string" },
    audio: { type: "string" },
    fixtures: { type: "string" },
    out: { type: "string" },
    repeat: { type: "string", default: "1" },
    case: { type: "string" },
    compare: { type: "string", multiple: true },
  },
});
const languages = ["minutes", "ask", "insights", "translation"];
const speech = ["transcription", "live"];
const digest = (value) => createHash("sha256").update(value).digest("hex");
const stats = (rows) => {
  const nearest = (measure, p) => {
    const times = rows
      .filter(({ failure }) => !failure)
      .map((r) => r[measure])
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    return times[Math.ceil(times.length * p) - 1] ?? null;
  };
  const rate = (unit) => {
    const scores = rows.flatMap(({ speech }) => (speech?.unit === unit ? [speech] : []));
    const units = scores.reduce((sum, score) => sum + score.units, 0);
    return units ? scores.reduce((sum, score) => sum + score.edits, 0) / units : null;
  };
  return {
    cases: rows.length,
    failures: rows.filter((r) => r.failure).length,
    casesPassingChecks: rows.filter((r) => Array.isArray(r.errors) && !r.errors.length).length,
    casesWithChecks: rows.filter((r) => Array.isArray(r.errors)).length,
    medianMs: nearest("ms", 0.5),
    p95Ms: nearest("ms", 0.95),
    medianFirstTextMs: nearest("firstMs", 0.5) ?? nearest("partialMs", 0.5),
    p95FinalLagMs: nearest("finalLagMs", 0.95),
    wordErrorRate: rate("word"),
    characterErrorRate: rate("character"),
  };
};

if (options.compare) {
  if (options.compare.length !== 2) throw Error("Supply two --compare reports.");
  const [a, b] = options.compare.map((path) => JSON.parse(readFileSync(path, "utf8")));
  if (
    a.feature !== b.feature ||
    a.dataset !== b.dataset ||
    a.planned !== b.planned ||
    [a, b].some((r) => r.summary.failures || r.rows.length !== r.planned)
  )
    throw Error("Compare complete reports for the same feature, cases and repeat count.");
  console.table([a, b].map((r) => ({ ...r.route, ...r.summary })));
  process.exit(0);
}

const features = [...new Set(options.feature ?? [])],
  repeat = Number(options.repeat);
if (
  !options.instance ||
  !features.length ||
  !features.every((f) => [...languages, ...speech].includes(f)) ||
  !Number.isSafeInteger(repeat) ||
  repeat < 1
)
  throw Error("Supply --instance with a disposable local app URL and at least one --feature.");
const textFixtures = options.fixtures ? JSON.parse(readFileSync(options.fixtures, "utf8")) : meetings;
const audioFeatures = features.some((f) => speech.includes(f));
if (audioFeatures && !options.audio) throw Error("Supply --audio with a manifest of reference clips.");
const password = process.env.OPENMIMI_EVAL_PASSWORD;
if (!password) throw Error("Set OPENMIMI_EVAL_PASSWORD for the disposable local workspace.");
const clips = audioFeatures
  ? JSON.parse(readFileSync(options.audio, "utf8")).map((fixture) => {
      if (
        !fixture.id ||
        !["en", "ja", "ja+en", "auto"].includes(fixture.language) ||
        !["word", "character"].includes(fixture.unit) ||
        !fixture.reference?.trim()
      )
        throw Error("Each audio clip needs an ID, language, reference, and scoring unit.");
      const file = resolve(dirname(options.audio), fixture.wav);
      const wav = readFileSync(file);
      const pcm = execFileSync(
        "ffmpeg",
        ["-v", "error", "-i", file, "-f", "s16le", "-ac", "1", "-ar", "16000", "pipe:1"],
        { maxBuffer: 20_000_000 },
      );
      const duration = pcm.length / 32_000;
      if (!duration || duration > 120 || wav.length > 5_000_000)
        throw Error("Use WAV clips of at most two minutes and 5 MB.");
      return { fixture: { ...fixture, duration }, wav, pcm, hash: digest(wav) };
    })
  : [];
const api = await connect(options.instance, password);
const directory = options.out ?? "evals/reports/functions-" + Date.now();
mkdirSync(directory, { recursive: true, mode: 0o700 });
for (const feature of features) {
  const isSpeech = speech.includes(feature);
  const cases = (isSpeech ? clips : textFixtures.map((fixture) => ({ fixture }))).filter(
    ({ fixture }) => !options.case || fixture.id === options.case,
  );
  if (!cases.length || new Set(cases.map(({ fixture }) => fixture.id)).size !== cases.length)
    throw Error("Select at least one case and use unique case IDs.");
  const route = await identity(api, feature);
  const report = {
    feature,
    route,
    dataset: digest(JSON.stringify(cases.map(({ fixture, hash }) => ({ fixture, hash })))),
    planned: cases.length * repeat,
    rows: [],
  };
  for (let pass = 1; pass <= repeat; pass++) {
    for (const { fixture, wav, pcm } of cases) {
      const start = performance.now();
      try {
        const result =
          feature === "live"
            ? await liveCase(api, fixture, pcm)
            : await recordCase(api, feature, fixture, wav);
        const row = { id: fixture.id, pass, ...result };
        if (isSpeech) {
          const heard =
            typeof row.output === "string" ? row.output : row.output.map(({ text }) => text).join(" ");
          row.speech = errorRate(fixture.reference, heard, fixture.unit);
          row.speech.unit = fixture.unit;
          if (feature === "transcription" && fixture.turns)
            row.speakers = scoreTurns(fixture.turns, row.output);
          if (fixture.maxError !== undefined)
            row.errors =
              row.speech.rate > fixture.maxError ? ["Speech error exceeds the manifest threshold."] : [];
        } else {
          row.errors = scoreText(feature, fixture, row.output);
        }
        report.rows.push(row);
      } catch (error) {
        report.rows.push({ id: fixture.id, pass, ms: performance.now() - start, failure: error.message });
        process.exitCode = 1;
      }
      const current = await identity(api, feature);
      if (JSON.stringify(current) !== JSON.stringify(route))
        throw Error("Provider configuration changed mid-run. Repeat the run on a dedicated instance.");
      report.summary = stats(report.rows);
      writeFileSync(resolve(directory, feature + ".json"), JSON.stringify(report, null, 2) + "\n", {
        mode: 0o600,
      });
    }
  }
  console.log(feature);
  console.table(report.summary);
}
