import { expect, test } from "vitest";
import type { Summary } from "../shared/minutes";
import { saveVersion, selectVersion, type Versions } from "../shared/summaryVersions";

function notes(title: string, done: boolean): Summary {
  return {
    title,
    sections: [
      {
        heading: title,
        blocks: [1, 2, 2, null].map((segment) => ({ kind: "todo", text: title, segment, done })),
      },
    ],
  };
}

test("only tasks with one matching source in both languages share completion", () => {
  const original = {
    minutesLanguage: "en",
    template: "retro",
    summary: notes("Send", false),
    edited: true,
    versions: {} as Versions,
  };
  const generated = saveVersion(original, "ja", notes("送る", false), { template: null });
  const changed = saveVersion(generated, "en", notes("Email", true));
  expect(changed.summary.sections[0]!.blocks.map((b) => b.done)).toEqual([true, false, false, false]);
  expect(changed.summary.title).toBe("送る");
  expect(selectVersion(changed, "en")).toMatchObject({
    edited: true,
    template: "retro",
    summary: notes("Email", true),
  });
  expect(original.summary).toEqual(notes("Send", false));
  expect(selectVersion(changed, "es")).toBe(changed);
  const fresh = saveVersion(changed, "ja", notes("メールを送る", false), { template: "retro" });
  expect(fresh.summary.sections[0]!.blocks[0]!.done).toBe(true);
  expect(fresh.versions.en?.summary.title).toBe("Email");
});
