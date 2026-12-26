import assert from "node:assert/strict";
import { test } from "node:test";
import { meetings } from "./function-cases.mjs";
import { errorRate, scoreText, scoreTurns } from "./function-score.mjs";

test("reference checks reject a wrong due date and an unrelated citation", () => {
  const fixture = meetings[0];
  assert.deepEqual(scoreText("ask", fixture, { text: "Priya, May 13 [1@0:10]" }), []);
  assert.equal(scoreText("ask", fixture, { text: "Priya, May 9 [1@0:00]" }).length, 2);
  assert.equal(
    scoreText("insights", fixture, [{ kind: "risk", text: "Rollback has no owner", segment: 0 }]).length,
    1,
  );
});
test("translation checks preserve meaning per line, including negation", () => {
  const fixture = meetings[0],
    output = {
      0: "5月9日は中止です。",
      1: "5月16日。Priyaは5月13日まで。",
      2: "ロールバック。",
      3: "5月12日。",
    };
  assert.deepEqual(scoreText("translation", fixture, output), []);
  output[0] = "5月9日に決まりました。";
  assert.equal(scoreText("translation", fixture, output).length, 1);
});
test("speech scoring includes insertions, deletions and Japanese substitutions", () => {
  assert.deepEqual(errorRate("One two three", "One five three four", "word"), {
    edits: 2,
    units: 3,
    rate: 2 / 3,
  });
  assert.equal(errorRate("北口。", "南口", "character").rate, 0.5);
  assert.equal(errorRate("one two", "", "word").rate, 1);
});
test("speaker scoring accepts any label names and penalizes merged speakers", () => {
  const reference = [
    { speaker: "A", start: 0, end: 1 },
    { speaker: "B", start: 1, end: 2 },
  ];
  assert.equal(
    scoreTurns(reference, [
      { speaker: "1", start: 0, end: 1 },
      { speaker: "2", start: 1, end: 2 },
    ]).wrongPairs,
    0,
  );
  assert.equal(scoreTurns(reference, [{ speaker: "1", start: 0, end: 2 }]).wrongPairs, 1);
});

test("minutes checks catch missing commitments and out-of-range evidence", () => {
  const fixture = meetings[0];
  const minutes = {
    sections: [
      {
        blocks: [
          { text: "Release on May 16", segment: 1 },
          { text: "Priya sends notes by May 13", segment: 1 },
          { text: "Find a rollback test owner", segment: 2 },
        ],
      },
    ],
  };
  assert.deepEqual(scoreText("minutes", fixture, minutes), []);
  minutes.sections[0].blocks[1] = { text: "Priya sends notes by May 14", segment: 99 };
  assert.equal(scoreText("minutes", fixture, minutes).length, 2);
});
