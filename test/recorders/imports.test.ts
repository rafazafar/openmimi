import { expect, test } from "vitest";
import { comu } from "../../shared/recorders/providers/comu/adapter";
import { wav } from "../../shared/recorders/protocols/wav";
import { inspect } from "../../src/recorders/inspect";

test("local identity follows content across names and rejects bad audio", async () => {
  const file = (name: string, n: number) => new File([wav(Uint8Array.of(0, n))], name);
  const info = await inspect(file("会議.wav", 1));
  expect(info).toMatchObject({ type: "audio/wav", duration: 1 / 16000 });
  expect(await inspect(file("renamed.WAV", 1))).toEqual(info);
  expect(await inspect(file("会議.wav", 2))).not.toEqual(info);
  expect(await inspect(new File([], "empty.wav"))).toEqual({ problem: "empty" });
  expect(await inspect(new File(["invalid"], "fake.mp3"))).toEqual({ problem: "format" });
  expect(await inspect(new File(["RIFF"], "broken.wav"))).toEqual({ problem: "format" });
});

test("Comu lists notes without audio and imports text with speaker names and times", async () => {
  const noteId = "note-1";
  const adapter = comu("kb_test", async (url, init) => {
    expect(init.redirect).toBe("manual");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer kb_test");
    const endpoint = new URL(url);
    expect(endpoint.origin).toBe("https://openapi-api.comu.com");
    if (endpoint.pathname.endsWith("paging")) {
      expect(JSON.parse(String(init.body))).toMatchObject({
        page: 1,
        pageSize: 1,
        needGenTempAudioUrl: false,
        trash: false,
      });
      return Response.json({
        success: true,
        data: { total: 2, data: [{ noteId, title: "Review", startTime: "2025-01-01T01:00:00+09:00" }] },
      });
    }
    expect(endpoint.searchParams.get("noteId")).toBe(noteId);
    return Response.json({
      success: true,
      data: endpoint.pathname.endsWith("querySummary")
        ? { noteId, noteSummaryDetailVO: { summaryContent: "# Plan\n- Friday" } }
        : {
            noteId,
            asrResultVO: [
              { content: "Hello", startTimeMs: 100, endTimeMs: 2100, speakerId: "a", speakerName: "Sam" },
            ],
          },
    });
  });
  const page = await adapter.list!({ limit: 1 });
  expect(page.next).toBe("2");
  expect(await adapter.read!(page.items[0]!, {})).toMatchObject({
    provider: "comu",
    externalId: noteId,
    segments: [{ text: "Hello", start: 0.1, end: 2.1 }],
    speakers: { speaker_0: "Sam" },
    summary: { title: "Review" },
  });
});
