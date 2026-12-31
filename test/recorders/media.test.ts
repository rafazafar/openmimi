import { env } from "cloudflare:workers";
import { beforeAll, expect, test } from "vitest";
import { normalizeRecording } from "../../shared/recorders/normalize";
import { audioKey } from "../../worker/db";
import { envSource, principal } from "../../worker/recorders/config";
import { openClaim, reserve } from "../../worker/recorders/import";
import { ingest, ingestPresignedAudio } from "../../worker/recorders/media";
import { fingerprint, releaseUpload, saveUploadSize } from "../../worker/recorders/store";
import { local } from "./fixtures/cloud";

const audio = new TextEncoder().encode("ID3 example");
const source = envSource(env, "pocket");
const recording = (externalId: string, size = audio.length) =>
  normalizeRecording({
    ...local,
    provider: source.provider,
    kind: "recordings",
    externalId,
    audio: { filename: "recording.mp3", contentType: "audio/mpeg", size },
  });

beforeAll(async () => {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO users(id,name,created_at) VALUES ('everyone','Everyone',1)",
  ).run();
});

test.each([false, true])(
  "a failed upload releases its claim for a retry (presigned %s)",
  async (presigned) => {
    const user = await principal(env, source);
    const record = recording("failed-" + presigned);
    const send = (bytes: Uint8Array<ArrayBuffer>) => {
      const response = new Response(bytes, { headers: { "Content-Type": "audio/mpeg" } });
      return presigned
        ? ingestPresignedAudio(env, source, user, "job", record, "https://cdn.test/file", {
            http: async () => response,
          })
        : ingest(env, source, user, "job", record, response.body!);
    };
    await expect(send(new Uint8Array(audio.length))).rejects.toThrow("Invalid provider audio.");
    const result = await send(audio);
    expect(result.status).toBe("created");
    expect((await env.FILES.head(audioKey(result.id!)))?.size).toBe(audio.length);
    expect(await send(audio)).toEqual({ id: result.id, status: "existing" });
  },
);

test("a retry can measure an existing object without uploading it again", async () => {
  const user = await principal(env, source);
  const record = recording("already-uploaded", 1);
  const { id, claim } = await reserve(env, user, source, record, "job", { authoritative: true });
  const { upload } = await openClaim(env, user, source, id!, claim!, record);
  await upload.complete([await upload.uploadPart(1, audio)]);
  const result = await ingestPresignedAudio(env, source, user, "job", record, "https://cdn.test/file", {
    http: async () => new Response(new Uint8Array([0]), { headers: { "Content-Type": "audio/mpeg" } }),
  });
  expect(result).toEqual({ id, status: "created" });
  expect(await env.DB.prepare("SELECT size FROM meetings WHERE id=?").bind(id).first("size")).toBe(
    audio.length,
  );
});

test("a stale attempt cannot resize or release another upload", async () => {
  const user = await principal(env, source);
  const record = recording("active");
  const { id, claim } = await reserve(env, user, source, record, "job", { authoritative: true });
  const { upload } = await openClaim(env, user, source, id!, claim!, record);
  for (const key of [
    { id: id!, claim: "stale", uploadId: upload.uploadId },
    { id: id!, claim: claim!, uploadId: "stale" },
  ]) {
    await expect(saveUploadSize(env.DB, key, 100, "other")).rejects.toThrow();
    expect((await releaseUpload(env.DB, key)).meta.changes).toBe(0);
  }
  expect((await openClaim(env, user, source, id!, claim!, record)).size).toBe(audio.length);
  await upload.abort();
  await releaseUpload(env.DB, { id: id!, claim: claim!, uploadId: upload.uploadId });
});

test.each([false, true])(
  "resume a measured import after an interruption (completed %s)",
  async (completed) => {
    const user = await principal(env, source);
    const record = recording("measured-" + completed, 1);
    const { id, claim } = await reserve(env, user, source, record, "job", { authoritative: true });
    const { upload } = await openClaim(env, user, source, id!, claim!, record);
    const part = await upload.uploadPart(1, audio);
    const measured = normalizeRecording({ ...record, audio: { ...record.audio, size: audio.length } });
    await saveUploadSize(
      env.DB,
      { id: id!, claim: claim!, uploadId: upload.uploadId },
      audio.length,
      await fingerprint(measured, source.folderId),
    );
    if (completed) await upload.complete([part]);
    const retry = (item: typeof record) =>
      ingestPresignedAudio(env, source, user, "job", item, "https://cdn.test/file", {
        http: async () => new Response(audio, { headers: { "Content-Type": "audio/mpeg" } }),
      });
    await expect(retry({ ...record, title: "A different recording" })).rejects.toMatchObject({ status: 409 });
    expect(await retry(record)).toEqual({ id, status: "created" });
    expect((await env.FILES.head(audioKey(id!)))?.size).toBe(audio.length);
  },
);
