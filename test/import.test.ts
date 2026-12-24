import { env } from "cloudflare:workers";
import { beforeAll, expect, test } from "vitest";
import type { Meeting } from "../shared/meetings";
import { access, person, serveKeys } from "./people";

const admin = { ...access, ADMIN_EMAIL: "boss@example.com" },
  boss = person("boss@example.com", admin),
  member = person("m@example.com", admin);
beforeAll(serveKeys);

const summary = {
  title: "定例",
  sections: [{ heading: "決定", blocks: [{ kind: "bullet", text: "金曜日にリリース", segment: null }] }],
};
const old = Date.UTC(2026, 1, 18, 8);
const record = {
  title: "キックオフ",
  createdAt: old,
  duration: 61.5,
  segments: [
    { speaker: "speaker_0", start: 0.72, end: 1.14, text: "はい。" },
    { speaker: "speaker_1", start: 2, end: 61, text: "Hello." },
  ],
  speakers: { speaker_1: "Emma" },
  summary,
};

async function start(who = boss) {
  const { id } = (await (
    await who("/meetings", "POST", { filename: "a.mp4", contentType: "video/mp4", size: 3, language: "ja" })
  ).json()) as { id: string };
  const { upload_id } = (await env.DB.prepare("SELECT upload_id FROM meetings WHERE id = ?")
    .bind(id)
    .first<{ upload_id: string }>())!;
  const part = await env.FILES.resumeMultipartUpload(`${id}/audio`, upload_id).uploadPart(
    1,
    new Uint8Array([1, 2, 3]),
  );
  return { id, parts: [{ partNumber: part.partNumber, etag: part.etag }] };
}
const get = async (id: string) => (await (await boss(`/meetings/${id}`)).json()) as Meeting;

test("an imported record keeps its transcript, minutes and date, and no work is started for it", async () => {
  const { id, parts } = await start();
  expect((await boss(`/meetings/${id}/import`, "POST", { ...record, parts })).status).toBe(204);
  const m = await get(id);
  expect(m).toMatchObject({
    status: "ready",
    error: null,
    name: "キックオフ",
    createdAt: old,
    duration: 61.5,
    contentType: "video/mp4",
    stored: true,
    speakers: { speaker_1: "Emma" },
    summary,
  });
  expect(m.segments).toEqual(record.segments.map((s, idx) => ({ idx, ...s })));
  expect(
    await env.DB.prepare("SELECT run_id, automated FROM meetings WHERE id = ?").bind(id).first(),
  ).toEqual({ run_id: null, automated: 1 });
  expect((await env.FILES.head(`${id}/audio`))!.size).toBe(3);
});
test("sending the same import twice changes nothing", async () => {
  const { id, parts } = await start();
  for (const title of ["キックオフ", "other"])
    expect((await boss(`/meetings/${id}/import`, "POST", { ...record, title, parts })).status).toBe(204);
  expect((await get(id)).name).toBe("キックオフ");
  expect((await get(id)).segments).toHaveLength(2);
});
test("a bad import is refused and can be sent again", async () => {
  const { id, parts } = await start();
  for (const wrong of [
    { title: "" },
    { createdAt: Date.now() + 1e9 },
    { duration: 0 },
    { summary: { title: 1 } },
    { speakers: [] },
    { segments: [{ speaker: "a", start: 3, end: 1, text: "x" }] },
    { parts: "x" },
  ])
    expect(
      (await boss(`/meetings/${id}/import`, "POST", { ...record, parts, ...wrong })).status,
      JSON.stringify(wrong),
    ).toBe(400);
  expect((await boss(`/meetings/${id}/import`, "POST", { ...record, summary: null, parts })).status).toBe(
    204,
  );
  expect((await get(id)).summary).toBeNull();
});
test("a translation comes along, line by line", async () => {
  const { id, parts } = await start(),
    send = (translation: unknown) =>
      boss(`/meetings/${id}/import`, "POST", { ...record, translation, parts });
  for (const wrong of [
    { language: "en", lines: ["Yes."] },
    { language: "xx", lines: ["Yes.", ""] },
    { language: "en", lines: [1, 2] },
  ])
    expect((await send(wrong)).status).toBe(400);
  expect((await send({ language: "en", lines: ["Yes.", ""] })).status).toBe(204);
  expect(await (await boss(`/meetings/${id}/translations/en`)).json()).toMatchObject({
    language: "en",
    status: "ready",
    error: null,
    missing: 1,
    lines: { 0: "Yes." },
  });
});
test("only someone who may edit the record can import into it", async () => {
  const { id, parts } = await start(member),
    send = (who: typeof boss) => who(`/meetings/${id}/import`, "POST", { ...record, parts });
  await env.DB.prepare("UPDATE meetings SET everyone = 1 WHERE id = ?").bind(id).run();
  expect((await send(person("other@example.com", admin))).status).toBe(403);
  await env.DB.prepare("UPDATE meetings SET everyone = 0 WHERE id = ?").bind(id).run();
  expect((await send(person("other@example.com", admin))).status).toBe(404);
  expect((await send(member)).status).toBe(204);
});
