import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { finish, spool, type Requester } from "./audio.ts";
import type { Job } from "../shared/runner.ts";
const job: Job = {
  id: "test",
  attempt: 1,
  call: null,
  meeting: "test",
  service: "finish",
  phase: "finishing",
  started: 0,
  stopping: 0,
};
test("restarting after a network outage replays each file under the original attempt", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "om-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const disk = spool(
    dir,
    async () => {
      throw Error("offline");
    },
    "first",
  );
  for (let i = 0; i < 30; i++) {
    const source = disk.capture({ ...job, attempt: i + 1 });
    source.push(Buffer.alloc(320000, i), "123", "田中");
    source.close();
    await assert.rejects(disk.drain());
  }
  const parts = new Set<string>();
  const fresh = spool(
    dir,
    async (url, method, data, headers) => {
      assert.equal(method, "PUT");
      assert.equal(headers?.["x-instance"], "first");
      assert.equal(decodeURIComponent(headers!["x-name"]!), "田中");
      assert.equal((data as Buffer).length, 320000);
      parts.add(url);
      return new Response();
    },
    "replacement",
  );
  await fresh.drain();
  await fresh.drain();
  assert.equal(parts.size, 30);
  assert.ok(fresh.empty());
});
test("mixing skips overlap from a replacement and cuts silence from named files", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "om-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const outputs = new Map<string, Buffer>();
  const source = [
    { piece: 1, track: "123", name: "田中", at: 1000 },
    { piece: 2, track: "456", name: "Bob", at: 1250 },
    { piece: 3, track: "123", name: "田中", at: 1500 },
  ];
  const request: Requester = async (path, method, body) => {
    if (method === "PUT") {
      outputs.set(path, body as Buffer);
      return new Response();
    }
    if (path.includes("&piece=")) {
      const pcm = new Uint8Array(32000).fill(1);
      pcm.fill(0, 6400, 12800);
      return new Response(pcm);
    }
    return Response.json(source);
  };
  const { tracks } = await finish(job, request, dir, new AbortController().signal);
  assert.equal(outputs.size, 3);
  assert.equal(tracks?.length, 2);
  assert.equal(tracks?.[0]?.person?.name, "田中");
  const parts = tracks![0]!.parts;
  assert.equal(parts[1]?.at, 0.4);
  assert.ok(Math.abs(parts.reduce((sum, p) => sum + p.length, 0) - 1.3) < 0.001);
  assert.equal(tracks![1]?.parts[0]?.at, 0.25);
});
