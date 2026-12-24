import { expect, test } from "vitest";
import { row, splitLine, joinLine, toRows, toSummary } from "../src/minutes/model/document";

test("minutes retain checked tasks, headings and transcript links", () => {
  const rows = [row("heading", " Decisions "), row("todo", " Ship ", 3, true), row("text", " ")];
  const summary = toSummary(" Release ", rows);
  expect(summary).toEqual({
    title: "Release",
    sections: [{ heading: "Decisions", blocks: [{ kind: "todo", text: "Ship", segment: 3, done: true }] }],
  });
  expect(toSummary(summary.title, toRows(summary))).toEqual(summary);
});

test("split removes the selection and starts plain text after a heading", () => {
  const heading = row("heading", "One and two");
  const split = splitLine([heading], heading, 3, 8);
  expect(split.rows.map((r) => [r.kind, r.text])).toEqual([
    ["heading", "One"],
    ["text", "two"],
  ]);
  expect(split.next.key).not.toEqual(heading.key);
  expect(heading.text).toBe("One and two");
  const joined = joinLine(split.rows, 1)!;
  expect(joined.focus).toEqual({ key: heading.key, offset: 3 });
  expect(joined.rows[0]?.text).toBe("Onetwo");
  expect(joinLine(joined.rows, 0)).toBeUndefined();
});
