import { linkName, readLink } from "../shared/links";
import { isWord, parseWords } from "../shared/words";
import { expect, test } from "vitest";
import { clock, exportMeeting, speakerIds, toSegments, type Word } from "../shared/transcript";
import type { Meeting } from "../shared/meetings";

const w = (text: string, start: number, speaker_id: string | null = "speaker_0", type = "word"): Word => ({
  text,
  start,
  end: start + 0.2,
  type,
  speaker_id,
});

test("a new speaker starts a new segment, and spaces between English words survive", () => {
  const s = toSegments([
    w("Hello", 0),
    w(" ", 0.2, "speaker_0", "spacing"),
    w("there.", 0.3),
    w("はい", 1, "speaker_1"),
  ]);
  expect(s.map((x) => [x.speaker, x.text])).toEqual([
    ["speaker_0", "Hello there."],
    ["speaker_1", "はい"],
  ]);
});
test("a pause splits only after a finished sentence", () => {
  expect(toSegments([w("えっと", 0), w("続きです。", 5), w("次に", 9)]).map((x) => x.text)).toEqual([
    "えっと続きです。",
    "次に",
  ]);
});
test("long speech is split at sentence ends, and never grows without limit", () => {
  const sentences = Array.from({ length: 12 }, (_, i) =>
    w("これは二十文字くらいの長さの文章になります。", i * 0.3),
  );
  expect(toSegments(sentences).every((x) => x.text.endsWith("。") && x.text.length < 120)).toBe(true);
  expect(
    toSegments(Array.from({ length: 1000 }, (_, i) => w("あ", i * 0.2))).every((x) => x.text.length <= 400),
  ).toBe(true);
});
test("words without a speaker or time stay with the words before them, and sounds are dropped", () => {
  const s = toSegments([
    w("A", 1, "speaker_1"),
    { text: "B", start: null, end: null, type: "word", speaker_id: null },
    w("(laughter)", 2, "speaker_0", "audio_event"),
  ]);
  expect(s).toEqual([{ idx: 0, speaker: "speaker_1", start: 1, end: 1.2, text: "AB" }]);
});
test("speaker IDs appear once in numeric order on private and shared pages", () => {
  const segments = [10, 2, 1, 10].map((n) => ({ speaker: `speaker_${n}` }));
  expect(speakerIds(segments)).toEqual(["speaker_1", "speaker_2", "speaker_10"]);
  expect(speakerIds([])).toEqual([]);
});

test("clock", () => expect([0, 65, 3725].map(clock)).toEqual(["0:00", "1:05", "1:02:05"]));

const meeting: Meeting = {
  id: "1",
  name: "定例",
  status: "ready",
  duration: 4000,
  createdAt: Date.UTC(2026, 11, 22),
  language: "ja+en",
  folderId: null,
  error: null,
  contentType: "audio/mpeg",
  deletedAt: null,
  ownerId: null,
  level: 2,
  everyone: 2,
  starred: false,
  given: false,
  isPublic: false,
  speakers: { speaker_0: "佐藤" },
  segments: [
    { idx: 0, speaker: "speaker_0", start: 3661.5, end: 3663.25, text: "以上です。" },
    { idx: 1, speaker: "speaker_1", start: 3664, end: 3665, text: "Thanks." },
  ],
  rev: 1,
  edited: false,
  template: null,
  minutesLanguage: null,
  insights: null,
  link: null,
  stored: true,
  notes: { bookmarks: [], highlights: [], comments: [], attachments: [] },
  translations: [],
  summary: {
    title: "定例",
    sections: [
      { heading: "", blocks: [{ kind: "text", text: "概要。", segment: null }] },
      {
        heading: "アクション",
        blocks: [
          { kind: "todo", text: "佐藤: 資料を送る", segment: 0, done: true },
          { kind: "bullet", text: "以上", segment: null },
        ],
      },
    ],
  },
};
test("exports use speaker names, correct subtitle times and the summary", () => {
  expect(exportMeeting(meeting, "srt")).toBe(
    "1\n01:01:01,500 --> 01:01:03,250\n佐藤: 以上です。\n\n2\n01:01:04,000 --> 01:01:05,000\nSpeaker 2: Thanks.\n",
  );
  expect(exportMeeting(meeting, "txt")).toBe("[1:01:01] 佐藤: 以上です。\n[1:01:04] Speaker 2: Thanks.\n");
  const md = exportMeeting(meeting, "md");
  expect(md).toContain("概要。\n\n## アクション\n\n- [x] 佐藤: 資料を送る\n- 以上\n\n## Transcript");
});

test("words are read from plain lists and CSV files", () => {
  expect(parseWords('\ufeffOpenMimi\r\n"Smith, ""JR"" John",note\n\n 売上高 \nOpenMimi')).toEqual([
    "OpenMimi",
    'Smith, "JR" John',
    "売上高",
  ]);
  expect(["a b c d e", "売上高", "a b c d e f", "x".repeat(51), "<b>", ""].map(isWord)).toEqual([
    true,
    true,
    false,
    false,
    false,
    false,
  ]);
});

test("links are understood, and private addresses refused", () => {
  const kind = (s: string) => {
    const l = readLink(s);
    return l && [l.kind, l.url];
  };
  for (const s of [
    "https://www.youtube.com/watch?v=jNQXAC9IVRw&t=3s",
    "youtu.be/jNQXAC9IVRw",
    "https://m.youtube.com/shorts/jNQXAC9IVRw",
    "https://youtube.com/live/jNQXAC9IVRw?x=1",
  ])
    expect(kind(s)).toEqual(["youtube", "https://www.youtube.com/watch?v=jNQXAC9IVRw"]);
  expect(kind("https://www.tiktok.com/@a/video/123?lang=en")).toEqual([
    "tiktok",
    "https://www.tiktok.com/@a/video/123",
  ]);
  expect(kind("https://www.dropbox.com/scl/fi/x/a.mp4?rlkey=k&dl=0")).toEqual([
    "file",
    "https://www.dropbox.com/scl/fi/x/a.mp4?rlkey=k&dl=1",
  ]);
  expect(kind("https://drive.google.com/file/d/AB-c/view?usp=sharing")![1]).toBe(
    "https://drive.usercontent.google.com/download?id=AB-c&export=download&confirm=t",
  );
  for (const s of [
    "",
    "hello",
    "ftp://a.com/x.mp3",
    "http://127.0.0.1/a.mp3",
    "http://[::1]/a.mp3",
    "http://localhost/a",
    "http://printer.local/a",
    "https://u:p@a.com/x",
    "https://a.com:8080/x",
    "http://localhost./a.mp3",
    "http://metadata.google.internal./x.mp3",
    "http://nas.lan/a.mp3",
  ])
    expect(kind(s)).toBeNull();
  expect(linkName(readLink("https://a.com/x/%E4%BC%9A.mp3")!)).toBe("会.mp3");
});
