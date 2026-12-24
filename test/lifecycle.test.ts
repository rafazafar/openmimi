import { env } from "cloudflare:workers";
import { test, expect } from "vitest";
import { saveTranscript, finishRun, startRun } from "../worker/meetings/lifecycle";

test("only the active transcription can replace translations and advance the meeting", async () => {
  const db = env.DB,
    id = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO meetings (id,filename,language,status,content_type,size,created_at,run_id) VALUES (?, 'a', 'en', 'transcribing', 'audio/mpeg', 1, 1, 'current')",
    )
    .bind(id)
    .run();
  await db.prepare("INSERT INTO translations VALUES (?, 'ja','ready',NULL,'original',1)").bind(id).run();
  const translated = () =>
    db.prepare("SELECT language FROM translations WHERE meeting_id=?").bind(id).first("language");
  const save = (run: string) =>
    saveTranscript(db, id, run, [{ idx: 0, start: 0, end: 1, text: "Hi", speaker: "a" }], {}, 1);
  await expect(startRun(env, "", id, "retry")).rejects.toThrow(/already being processed/);
  expect(await save("old")).toBe(false);
  expect(await translated()).toBe("ja");
  expect(await save("current")).toBe(true);
  expect(await translated()).toBeNull();
  expect(await save("current")).toBe(false);
  expect(await finishRun(db, id, "old", "failed", "late")).toBe(false);
  expect(await finishRun(db, id, "current", "ready", null)).toBe(true);
  expect(await finishRun(db, id, "current", "failed", "late")).toBe(false);
});
