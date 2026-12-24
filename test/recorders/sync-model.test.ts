import { expect, test, vi } from "vitest";
import { syncRequest, waitForImport, type Report } from "../../src/recorders/model/sync";
const pause = async () => {};
test("only an explicit selection binds the displayed destination", () => {
  const source = { id: "local", audio: false, folderId: "private" };
  expect(syncRequest(source, true, "note")).toEqual({
    path: "/local/pull",
    body: { externalId: "note", expectedFolderId: "private", selection: { audio: false } },
  });
  expect(syncRequest(source, false).body).not.toHaveProperty("expectedFolderId");
});
test("a completed import preserves pagination and stops polling", async () => {
  const reports: Report[] = [
    { state: "queued" },
    { state: "running" },
    { state: "done", result: { next: "next" } },
  ];
  expect(await waitForImport(async () => reports.shift()!, pause)).toEqual({
    state: "done",
    items: [],
    more: true,
  });
});
test("server failures and long-running imports have distinct outcomes", async () => {
  expect(await waitForImport(async () => ({ state: "failed", result: { code: "disabled" } }), pause)).toEqual(
    { state: "failed", code: "disabled" },
  );
  const read = vi.fn(async () => ({ state: "running" }) as const);
  expect(await waitForImport(read, pause)).toEqual({ state: "background" });
  expect(read).toHaveBeenCalledTimes(120);
});
