import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { normalizeRecording } from "../../shared/recorders/normalize";
import { exportMeeting } from "../../shared/transcript";
import type { Meeting } from "../../shared/meetings";
import app from "../../worker/index";
import { principal, envSource, sources } from "../../worker/recorders/config";
import { ingest, ingestCloud } from "../../worker/recorders/media";
import { reserve } from "../../worker/recorders/import";
import { cleanup } from "../../worker/recorders/sync";
import { access, idOf, person, serveKeys } from "../people";
import { local, summary } from "./fixtures/cloud";

beforeAll(serveKeys);
afterAll(() => vi.unstubAllGlobals());
const owner = "editor@example.com";
async function profile(id: string, extra = {}) {
  const userId = await idOf(person(owner));
  const config = {
    ...access,
    RECORDER_SOURCES: JSON.stringify([{ id, userId, paths: ["onemira-okf"], ...extra }]),
  };
  return {
    config,
    userId,
    who: person(owner, config),
    other: person("other@example.com", config),
    path: "/recorders/" + id + "/import",
  };
}

test("Access sources are principal-scoped, transfer hides the ID and inaccessible folders fail closed", async () => {
  const { config, who, other, path } = await profile("mine");
  expect((await other(path, "POST", local)).status).toBe(404);
  expect(await (await other("/recorders")).json()).toMatchObject({ sources: [] });
  const blocked = await profile("blocked", { folderId: "missing" });
  expect((await blocked.who(blocked.path, "POST", local)).status).toBe(403);
  await who("/workspace", "PATCH", { newRecords: "private" });
  const { id } = (await (await who(path, "POST", local)).json()) as { id: string };
  expect((await other("/meetings/" + id)).status).toBe(404);
  await env.DB.prepare("UPDATE meetings SET owner_id=? WHERE id=?")
    .bind(await idOf(other), id)
    .run();
  expect(await (await who(path, "POST", local)).json()).toEqual({ status: "skipped" });
  expect(sources({ ...config, ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" })).toEqual([]);
});
test("text-only public links never opt into future media, untimed exports omit timestamps", async () => {
  const { who, path } = await profile("share");
  await who("/workspace", "PATCH", { publicLinks: true });
  const { id } = (await (await who(path, "POST", local)).json()) as { id: string };
  const link = (await (await who("/meetings/" + id + "/public", "PUT", { media: true })).json()) as {
    path: string;
  };
  expect(link).toMatchObject({ media: false, transcript: true, notes: false });
  const recording = { ...local, audio: { filename: "x.wav", size: 48, contentType: "audio/wav" } };
  expect((await who(path, "POST", { recording, attach: true })).status).toBe(409);
  const m = (await (await who("/meetings/" + id)).json()) as Meeting;
  expect(m.importedTranscript).toBe(true);
  expect(exportMeeting(m, "md")).not.toContain("0:00");
  expect(exportMeeting(m, "srt")).toBe("");
  const response = await app.request("https://mimi.test" + link.path + "/data", {}, access);
  expect(await response.json()).toMatchObject({ stored: false, notes: false, timed: false });
});
test("unofficial and experimental gates are independent, even with valid local authentication", async () => {
  for (const extra of [
    { unofficial: true },
    { experimental: true },
    { experimental: "true", unofficial: true },
  ]) {
    const { who, path } = await profile("device", { paths: ["hidock-jensen"], ...extra });
    expect((await who(path, "POST", local)).status).toBe(403);
  }
});
test("expired multipart claims cannot resume, and cleanup releases only unfinished records", async () => {
  const { who, path } = await profile("abandoned");
  const recording = { ...local, audio: { filename: "x.wav", size: 48, contentType: "audio/wav" } };
  const { id, claim } = (await (await who(path, "POST", recording)).json()) as { id: string; claim: string };
  await env.DB.prepare("UPDATE recorder_items SET lease_until=0 WHERE meeting_id=?").bind(id).run();
  expect(
    (
      await who("/recorders/abandoned/uploads/" + id + "/parts/1", "PUT", new Uint8Array(48), {
        "X-Recorder-Claim": claim,
      })
    ).status,
  ).toBe(409);
  await cleanup(env);
  expect((await who("/meetings/" + id)).status).toBe(404);
  expect((await who(path, "POST", local)).status).toBe(201);
});
test("guarded D1 batches split multibyte text and translations without losing global indices", async () => {
  const { who, path } = await profile("large");
  const line = "あ".repeat(18000),
    segments = Array.from({ length: 22 }, (_, i) => ({ text: line + i }));
  const r = await who(path, "POST", {
    ...local,
    segments,
    translation: { language: "ja", lines: segments.map((v) => v.text) },
  });
  expect(r.status).toBe(201);
  const { id } = (await r.json()) as { id: string };
  expect(
    await env.DB.prepare("SELECT count(*) AS n FROM segments WHERE meeting_id=?").bind(id).first("n"),
  ).toBe(22);
  expect(
    await env.DB.prepare("SELECT count(*) AS n FROM translated WHERE meeting_id=?").bind(id).first("n"),
  ).toBe(22);
  const oversized = await who(path, "POST", { ...local, segments: Array(90).fill({ text: line }) });
  expect(oversized.status).toBe(413);
});
test("verified newer snapshots only fill a missing field and never replace user edits", async () => {
  const { config, who } = await profile("snapshots", { paths: ["pocket-rest"] });
  const s = envSource(config, "snapshots"),
    user = await principal(config, s);
  const write = (externalId: string, day: number, data: object) =>
    reserve(
      config,
      user,
      s,
      normalizeRecording({
        ...local,
        externalId,
        provider: "pocket",
        revision: "2025-01-0" + day + "T00:00:00Z",
        ...data,
      }),
      crypto.randomUUID(),
      { authoritative: true },
    );
  for (const [i, original] of [{ segments: [], summary }, {}, {}].entries()) {
    const { id } = await write(String(i), 2, original);
    expect((await write(String(i), 1, { summary })).status).toBe("existing");
    if (i === 2) await who("/meetings/" + id, "PATCH", { title: "New title" });
    expect((await write(String(i), 3, { summary })).status).toBe(i === 2 ? "existing" : "enriched");
    const result = (await (await who("/meetings/" + id)).json()) as Meeting;
    expect(result.segments).toHaveLength(1);
    expect(result.summary).toEqual(i === 2 ? null : summary);
  }
});
test("webhook rotation accepts the old key only inside the five-minute overlap", async () => {
  const { config } = await profile("rotate", { paths: ["omi-push"], uid: "expected" });
  const deliver = (age: number, token: string, uid = "expected") =>
    app.request(
      "https://mimi.test/api/hooks/recorders/omi/rotate/memory?uid=" + uid,
      {
        method: "POST",
        headers: { "X-OpenMimi-Webhook-Token": token, "content-type": "application/json" },
        body: '{"discarded":true}',
      },
      {
        ...config,
        RECORDER_CREDENTIALS: JSON.stringify({
          rotate: {
            OMI_WEBHOOK_SECRET: "new",
            PREVIOUS_WEBHOOK_SECRET: "old",
            ROTATED_AT: String(Date.now() - age),
          },
        }),
      },
    );
  expect((await deliver(1000, "old")).status).toBe(204);
  expect((await deliver(301000, "old")).status).toBe(401);
  expect((await deliver(301000, "new")).status).toBe(204);
  expect((await deliver(1000, "new", "someone-else")).status).toBe(401);
});

test("a rejected media host or corrupt download cannot strand a cloud reservation", async () => {
  const { config } = await profile("pocket", { paths: ["pocket-rest"], audioHosts: ["cdn.test"] });
  const s = envSource(config, "pocket"),
    user = await principal(config, s);
  const m = normalizeRecording({
    ...local,
    provider: "pocket",
    kind: "recordings",
    audio: { filename: "a.mp3", contentType: "audio/mpeg", size: 4 },
  });
  await expect(
    ingestCloud(config, s, user, "wrong-host", {
      ...m,
      audio: {
        kind: "url",
        url: "https://cdn.test.other.test/signed",
        expiresAt: Date.now() + 30000,
        refresh: async () => {
          throw new Error();
        },
      },
    }),
  ).rejects.toThrow("Unexpected media host");
  await expect(ingest(config, s, user, "corrupt", m, new Blob(["oops"]).stream())).rejects.toThrow(
    "Invalid provider audio",
  );
  expect(await ingest(config, s, user, "retry", m, new Blob(["ID3!"]).stream())).toMatchObject({
    status: "created",
  });
});
