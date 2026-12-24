import { expect, test } from "vitest";
import { parse } from "valibot";
import { meetingEdit, segmentEdit, speakerEdit, minutesEdit } from "../shared/contracts/meetings";
import { endpoint } from "../src/api/contract";
import { meetings } from "../worker/meetings";

test("all meeting edit contracts match the Worker and escape path parameters", () => {
  const routes = meetings.routes.map((route) => [route.method, route.path]);
  for (const contract of [meetingEdit, segmentEdit, speakerEdit, minutesEdit]) {
    expect(routes).toContainEqual([contract.method, contract.path]);
  }
  expect(endpoint(speakerEdit.path, { id: "sample", speaker: "A/B" })).toBe(
    "/meetings/sample/speakers/A%2FB",
  );
  expect(endpoint(segmentEdit.path, { id: "sample", idx: 0 })).toBe("/meetings/sample/segments/0");
});
test("minutes require an integer revision, supported language and valid document", () => {
  const edit = { rev: 2, language: "en", summary: { title: "Test", sections: [] } };
  expect(parse(minutesEdit.input, edit)).toEqual(edit);
  for (const invalid of [{ rev: 1.5 }, { language: "unknown" }, { summary: { sections: [] } }]) {
    expect(() => parse(minutesEdit.input, { ...edit, ...invalid })).toThrow();
  }
  expect(() => parse(minutesEdit.output, { rev: "3" })).toThrow();
});
