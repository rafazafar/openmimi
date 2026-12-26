const normalized = (value) =>
  String(value ?? "")
    .normalize("NFKC")
    .toLowerCase();
const contains = (value, alternatives) =>
  alternatives.some((item) => normalized(value).includes(normalized(item)));
const facts = (value, expected) =>
  expected.flatMap((options) => (contains(value, options) ? [] : ["Missing " + options.join(" / ")]));

export function scoreText(feature, fixture, output) {
  const { forbidden = [], evidence = [] } = fixture;
  switch (feature) {
    case "minutes": {
      const blocks = output.sections.flatMap(({ blocks }) => blocks);
      return [
        ...facts(blocks.map(({ text }) => text).join("\n"), fixture.minutes),
        ...blocks.flatMap(({ segment }) =>
          segment === null || (Number.isInteger(segment) && segment >= 0 && segment < fixture.lines.length)
            ? []
            : ["Invalid minutes citation"],
        ),
      ];
    }
    case "ask":
      return [
        ...facts(output.text, fixture.answer),
        ...forbidden
          .filter((value) => contains(output.text, [value]))
          .map((value) => "Unsupported answer: " + value),
        ...(evidence.length &&
        !evidence.some((i) =>
          output.text.includes(`[1@${Math.floor((i * 10) / 60)}:${String((i * 10) % 60).padStart(2, "0")}]`),
        )
          ? ["Missing reference citation"]
          : []),
      ];
    case "insights": {
      const { kinds, terms, evidence } = fixture.insight;
      return output.some(
        (i) => kinds.includes(i.kind) && evidence.includes(i.segment) && !facts(i.text, terms).length,
      )
        ? []
        : ["Missing reference insight or its evidence"];
    }
    case "translation":
      return [
        ...fixture.translation.flatMap((required, i) =>
          facts(output[i], required).map((fact) => `Line ${i + 1}: ${fact}`),
        ),
        ...(Object.keys(output).length === fixture.lines.length ? [] : ["Translation line count changed"]),
      ];
    default:
      throw Error("Unknown text function");
  }
}

export function errorRate(reference, hypothesis, unit) {
  const tokens = (s) => {
    const clean = normalized(s)
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .trim();
    return unit === "character" ? Array.from(clean.replace(/\s/gu, "")) : clean.split(/\s+/u).filter(Boolean);
  };
  const a = tokens(reference),
    b = tokens(hypothesis);
  if (!a.length) throw Error("Speech reference is empty");
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + Number(a[i - 1] !== b[j - 1]),
      );
    previous = current;
  }
  return { edits: previous[b.length], units: a.length, rate: previous[b.length] / a.length };
}

// For non-overlapping hand-labeled turns, compare the nearest segment at each
// turn's midpoint. Pairwise scoring is independent of the provider's speaker IDs.
export function scoreTurns(referenceTurns, segments) {
  const predicted = referenceTurns.map(({ start, end }) => {
    const middle = (start + end) / 2;
    return segments.find((segment) => segment.start <= middle && middle < segment.end)?.speaker;
  });
  let pairs = 0,
    wrongPairs = 0;
  for (let a = 0; a < predicted.length; a++)
    for (let b = a + 1; b < predicted.length; b++) {
      pairs++;
      if (
        !predicted[a] ||
        !predicted[b] ||
        (predicted[a] === predicted[b]) !== (referenceTurns[a].speaker === referenceTurns[b].speaker)
      )
        wrongPairs++;
    }
  return {
    turns: predicted.length,
    missed: predicted.filter((speaker) => !speaker).length,
    pairs,
    wrongPairs,
  };
}
