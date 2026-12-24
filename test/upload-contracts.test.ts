import { importReceipt } from "../shared/recorders/bridge";
import { expect, test } from "vitest";
import { safeParse } from "valibot";
import { beginUpload } from "../shared/contracts/upload";
import { partReceipt } from "../shared/uploads";
test("validate an upload before a client uses the id", () => {
  for (const value of [{}, { id: 1 }, { id: "" }])
    expect(safeParse(beginUpload.output, value).success).toBe(false);
  expect(safeParse(beginUpload.output, { id: "meeting" }).success).toBe(true);
});
test("validate part order and receipts before completion", async () => {
  for (const part of [null, { partNumber: 2, etag: "tag" }, { partNumber: 1, etag: "" }])
    await expect(partReceipt(Response.json(part), 1)).rejects.toThrow("Invalid upload receipt");
  const part = { partNumber: 1, etag: "tag" };
  expect(await partReceipt(Response.json(part), 1)).toEqual(part);
});
test("reject invalid recorder replies before sending any media", async () => {
  for (const reply of [
    {},
    { status: "created" },
    { status: "pending", claim: "key", partSize: 0, id: "abc" },
    { status: "pending", claim: "key", partSize: 8, id: "../abc" },
  ])
    await expect(importReceipt(Response.json(reply))).rejects.toThrow();
});
