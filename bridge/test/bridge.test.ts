import { expect, test } from "vitest";
import { recording } from "../../shared/recorders/normalize";
import { client } from "../client";
import { parseCli, pullPlaud } from "../plaud";
import { messages } from "../stdio";

test("stdio handles UTF-8 split between bytes and skips notifications", async () => {
  async function* chunks() {
    for (const b of new TextEncoder().encode('{"method":"notifications/test"}\n{"id":1,"result":"声"}\n')) yield Uint8Array.of(b);
  }
  expect((await messages(chunks()).next()).value).toEqual({ id: 1, result: "声" });
});
test("authentication is scoped to one principal and uploader sends claims only for multipart requests", async () => {
  const paths: string[] = [];
  const send = await client("https://mimi.test", "test", "everyone", async (url, init) => {
    const path = new URL(url).pathname;
    paths.push(path);
    expect(new Headers(init.headers).has("X-Recorder-Claim")).toBe(path.includes("/uploads/"));
    expect(init.redirect).toBe("error");
    if (path === "/api/session") return Response.json({ signedIn: true, me: { id: "everyone" } });
    if (path.endsWith("import")) return Response.json({ id: "m", claim: "abc", partSize: 2 });
    if (path.includes("parts")) return Response.json({ partNumber: 1, etag: "test" });
    return Response.json({ id: "m", status: "created" });
  });
  const blob = new Blob(["abc"]);
  expect(await send("local", recording("clip", "files", "test", "Example", 1, {}, { kind: "blob", contentType: "audio/ogg", size: 3, blob, filename: "a.ogg" }))).toMatchObject({ id: "m" });
  expect(paths).toHaveLength(5);
  await expect(client("https://mimi.test", "test", "me", async () => Response.json({ signedIn: false }))).rejects.toThrow();
});
test("Plaud refuses a different audio host before download", async () => {
  await expect(pullPlaud("x", "cdn.test", async () => undefined, async (op) => op === "file" ? { id: "x", audio: true } : "https://evil.test/x")).rejects.toThrow();
});
test("CLI labeled output excludes the expiry notice and handles missing start time", () => {
  expect(parseCli("audio", "Audio Download URL:\n\nhttps://cdn.test/url\nNote: Expires in 24 hours.")).toBe("https://cdn.test/url");
  expect(parseCli("file", "File Details:\n  id:   x\n  name:  Standup\n  start_at:  -\n  audio: available")).toMatchObject({ id: "x", name: "Standup", start_at: undefined, audio: true });
});
test("reopenable streams split at part boundaries and reject short reads before finishing", async () => {
  const sent: string[] = [];
  const send = await client("https://mimi.test", "test", "everyone", async (url, init) => {
    if (url.endsWith("session")) return Response.json({ signedIn: true, me: { id: "everyone" } });
    if (url.endsWith("import")) return Response.json({ id: "m", claim: "abc", partSize: 3 });
    if (init.body instanceof Blob) {
      sent.push(await init.body.text());
      return Response.json({ partNumber: sent.length, etag: "part" });
    }
    sent.push("finished");
    return Response.json({ id: "m", status: "created" });
  });
  const upload = (size: number) => send("local", recording("clip", "files", "clip-1", "Example", 1, {}, {
    kind: "stream", open: () => new Blob(["abcdefg"]).stream(), filename: "a.ogg", contentType: "audio/ogg", size,
  }));
  await upload(7);
  expect(sent).toEqual(["abc","def","g","finished"]);
  await expect(upload(8)).rejects.toThrow("Truncated");
  await expect(upload(6)).rejects.toThrow("Oversized");
  expect(sent.filter((s) => s === "finished")).toHaveLength(1);
});

test("the session request requires an unambiguous app origin", async () => {
  let sent = false;
  for (const url of ["https://mimi.test/path", "https://mimi.test/?query", "https://user@mimi.test"]) {
    await expect(client(url, "test", "everyone", async () => { sent = true; return Response.json({}); })).rejects.toThrow();
  }
  expect(sent).toBe(false);
});
