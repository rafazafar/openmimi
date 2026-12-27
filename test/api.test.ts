import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, test, vi } from "vitest";
import { type Folder, MAX_FOLDER_DEPTH } from "../shared/library";
import { type Meeting, type MeetingListItem } from "../shared/meetings";
import { PART_SIZE, type UploadedPart } from "../shared/uploads";
import { type Session } from "../shared/accounts";
import type { CustomTemplate } from "../shared/templates";
import type { Translation, VocabularyWord } from "../shared/words";
import { summarize } from "../worker/minutes";

let cookie = "";
const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
  exports.default.fetch(
    new Request(`https://mimi.test/api${path}`, {
      method,
      headers: { cookie, "x-requested-with": "test", ...headers },
      body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
    } as RequestInit),
  );
const login = (password: string, ip = "1.1.1.1") =>
  call("/login", "POST", { password }, { "cf-connecting-ip": ip });

async function upload(content: Uint8Array | string, extra: Record<string, unknown> = {}) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const made = await call("/meetings", "POST", {
    filename: "weekly.mp3",
    contentType: "audio/mpeg",
    size: bytes.length,
    language: "ja+en",
    ...extra,
  });
  expect(made.status).toBe(201);
  const { id } = (await made.json()) as { id: string },
    parts: UploadedPart[] = [];
  for (let i = 0; i * PART_SIZE < bytes.length; i++) {
    const part = bytes.slice(i * PART_SIZE, (i + 1) * PART_SIZE);
    parts.push(
      await (
        await call(`/meetings/${id}/parts/${i + 1}`, "PUT", part, { "content-length": String(part.length) })
      ).json(),
    );
  }
  return { id, done: await call(`/meetings/${id}/complete`, "POST", { parts }) };
}
const get = async (id: string) => (await (await call(`/meetings/${id}`)).json()) as Meeting;
/** What the AI was sent for these minutes. */
const asked = (m: Meeting) => m.summary!.sections[0]!.blocks.map((b) => b.text).join("\n");
const settled = (id: string) =>
  vi.waitFor(
    async () => {
      const m = await get(id);
      expect(["ready", "failed"]).toContain(m.status);
      return m;
    },
    { timeout: 8000, interval: 50 },
  );

beforeAll(async () => {
  const res = await login("correct horse");
  expect(res.status).toBe(204);
  expect(res.headers.get("set-cookie")).toMatch(/HttpOnly.*Secure.*SameSite=Strict/);
  cookie = res.headers.get("set-cookie")!.split(";")[0]!;
});

test("nothing is readable without the password", async () => {
  const good = cookie;
  for (const c of ["", "openmimi=9999999999999", good.slice(0, -6) + "AAAAA%3D"]) {
    cookie = c;
    expect((await call("/meetings")).status).toBe(401);
    expect((await call("/meetings/x/audio")).status).toBe(401);
    expect((await call("/meetings/x", "DELETE")).status).toBe(401);
    expect((await call("/folders")).status).toBe(401);
    expect((await call("/folders/x", "DELETE")).status).toBe(401);
    expect((await call("/usage")).status).toBe(401);
    expect((await call("/recorders")).status).toBe(401);
    expect((await call("/recorders/connections", "POST", {})).status).toBe(401);
    expect((await call("/people")).status).toBe(401);
    expect((await call("/trash/x", "DELETE")).status).toBe(401);
  }
  cookie = good;
});
test("password guessing is slowed down", async () => {
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await login("wrong", "2.2.2.2")).status);
  expect(codes[0]).toBe(401);
  expect(codes.at(-1)).toBe(429);
});

test("an uploaded recording becomes a transcript and a summary, and can be corrected", async () => {
  const { id, done } = await upload("some audio");
  expect(done.status).toBe(202);
  expect((await call(`/meetings/${id}/complete`, "POST", { parts: [] })).status).toBe(202);
  let m = await settled(id);
  expect(m).toMatchObject({
    status: "ready",
    error: null,
    duration: 12.5,
    name: "リリース会議",
    speakers: { speaker_1: "Emma" },
  });
  expect(m.segments.map((s) => s.text)).toEqual(["リリースは金曜日です。", "Sounds good.", "ja/en/10"]);
  expect(m.summary!.sections.map((s) => s.heading)).toEqual(["概要", "決定事項", "アクション"]);
  expect(asked(m)).toContain("[1] Emma: Sounds good.");
  expect(m.summary!.sections[2]!.blocks[0]).toEqual({ kind: "todo", text: "Emma: 告知", segment: null });

  await call(`/meetings/${id}`, "PATCH", { title: "週次" });
  await call(`/meetings/${id}/speakers/speaker_0`, "PUT", { name: "佐藤" });
  await call(`/meetings/${id}/speakers/speaker_0`, "PUT", { name: "鈴木" });
  await call(`/meetings/${id}/segments/1`, "PATCH", { text: "Sounds great." });
  expect((await call(`/meetings/${id}/speakers/nobody`, "PUT", { name: "x" })).status).toBe(404);
  m = await get(id);
  expect([m.name, m.speakers.speaker_0, m.segments[1]!.text]).toEqual(["週次", "鈴木", "Sounds great."]);

  expect((await call(`/meetings/${id}/summarize`, "POST", {})).status).toBe(202);
  m = await settled(id);
  expect(asked(m)).toContain("鈴木: リリース");
  expect(m.segments[1]!.text).toBe("Sounds great.");
  expect(m.name).toBe("週次");
});

test("a recording too large to send is fetched by ElevenLabs, from an address that closes when the run ends", async () => {
  const { id } = await upload("some audio"),
    again = (origin: string) =>
      exports.default.fetch(
        new Request(`${origin}/api/meetings/${id}/transcribe`, {
          method: "POST",
          headers: { cookie, "x-requested-with": "test" },
          body: JSON.stringify({ language: "ja" }),
        }),
      );
  await settled(id);
  // The size of a real recording that Cloudflare would not send.
  await env.DB.prepare("UPDATE meetings SET size = 424704473 WHERE id = ?").bind(id).run();
  expect((await again("https://mimi.test")).status).toBe(202);
  const { run } = (await env.DB.prepare("SELECT run_id AS run FROM meetings WHERE id = ?")
      .bind(id)
      .first<{ run: string }>())!,
    address = `https://mimi.test/p/recording/${id}/${run}`;
  const visit = (headers = {}, method = "GET", url = address) =>
    exports.default.fetch(new Request(url, { method, headers }));
  const open = await vi.waitFor(
      async () => {
        const r = await visit();
        expect(r.status).toBe(200);
        return r;
      },
      { timeout: 1000, interval: 50 },
    ),
    part = await visit({ range: "bytes=5-" });
  expect([
    open.headers.get("content-type"),
    open.headers.get("cache-control"),
    new TextDecoder().decode(await open.arrayBuffer()),
  ]).toEqual(["audio/mpeg", "private, no-store", "some audio"]);
  expect([part.status, new TextDecoder().decode(await part.arrayBuffer())]).toEqual([206, "audio"]);
  expect((await visit({}, "HEAD")).headers.get("content-length")).toBe("10");
  expect((await visit({}, "GET", `https://mimi.test/p/recording/${id}/${crypto.randomUUID()}`)).status).toBe(
    404,
  );

  const m = await settled(id);
  expect(m).toMatchObject({ status: "ready", error: null, duration: 1440 });
  expect(m.segments.map((s) => s.text).join("")).toBe(address);
  expect((await visit()).status).toBe(404);
  // A run that ended without reporting back must not leave the recording open.
  await env.DB.prepare("UPDATE meetings SET status = 'transcribing' WHERE id = ?").bind(id).run();
  expect((await visit()).status).toBe(404);
  await env.DB.prepare("UPDATE meetings SET status = 'ready' WHERE id = ?").bind(id).run();

  // Without https there is no address to fetch from. This is `npm run dev`, which has no limit either.
  await again("http://localhost");
  expect((await settled(id)).segments.at(-1)!.text).toBe("ja//10");
});
test("search finds words inside transcripts and treats % as a plain character", async () => {
  const { id } = await upload("find me", { filename: "100%.mp3" });
  await settled(id);
  await call(`/meetings/${id}/segments/0`, "PATCH", {
    text: "来年度の予算についてはRoadmapと合わせて次回の定例で決めます",
  });
  const find = async (q: string) =>
    (await (await call(`/meetings?q=${encodeURIComponent(q)}`)).json()) as MeetingListItem[];
  expect((await find("予算")).map((r) => [r.id, r.match])).toEqual([
    [id, "来年度の予算についてはRoadmapと合わせて次回の定例で決めます"],
  ]);
  expect(await find("予算についてはroadmapと合わせて次回の定例で決めます")).toHaveLength(1);
  expect(await find("%%")).toEqual([]);
});

test("a large recording uploads in parts and streams back by range", async () => {
  const bytes = new Uint8Array(PART_SIZE + 1000).map((_, i) => i % 251),
    { id, done } = await upload(bytes);
  expect(done.status).toBe(202);
  const res = await call(`/meetings/${id}/audio`, "GET", undefined, {
    range: `bytes=${PART_SIZE - 2}-${PART_SIZE + 1}`,
  });
  expect([res.status, res.headers.get("content-range"), res.headers.get("content-type")]).toEqual([
    206,
    `bytes ${PART_SIZE - 2}-${PART_SIZE + 1}/${bytes.length}`,
    "audio/mpeg",
  ]);
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(PART_SIZE - 2, PART_SIZE + 2));
  const tail = await call(`/meetings/${id}/audio`, "GET", undefined, { range: "bytes=-3" });
  expect(tail.headers.get("content-range")).toBe(
    `bytes ${bytes.length - 3}-${bytes.length - 1}/${bytes.length}`,
  );
  await tail.arrayBuffer();
  expect(
    (await call(`/meetings/${id}/audio`, "GET", undefined, { range: `bytes=${bytes.length}-` })).status,
  ).toBe(416);
  await settled(id);
});

test("failures say why and can be retried", async () => {
  const bad = await settled((await upload("REJECT")).id);
  expect([bad.status, bad.error]).toEqual(["failed", "ElevenLabs returned 400: Unsupported audio"]);
  const silent = await settled((await upload("SILENT")).id);
  expect(silent.error).toBe("No speech was found in this recording.");
  expect((await call(`/meetings/${silent.id}/transcribe`, "POST", { language: "auto" })).status).toBe(202);
  expect((await settled(silent.id)).language).toBe("auto");
});
test("a failed summary keeps the transcript", async () => {
  const m = await settled((await upload("a".repeat(400000))).id);
  expect(m).toMatchObject({
    status: "ready",
    summary: null,
    error: "Minutes could not be generated. The AI server returned 401: Bad key",
  });
  expect(m.segments).toHaveLength(3);
});

test("rejects files that are not media, and uploads that do not add up", async () => {
  const make = (b: Record<string, unknown>) =>
    call("/meetings", "POST", { filename: "a.mp3", contentType: "", size: 5, language: "ja", ...b });
  expect((await make({ filename: "page.html", contentType: "text/html" })).status).toBe(400);
  expect((await make({ size: 0 })).status).toBe(400);
  expect((await make({ language: "xx" })).status).toBe(400);
  const { id } = (await (await make({ size: 9 })).json()) as { id: string };
  const part = await (
    await call(`/meetings/${id}/parts/1`, "PUT", new Uint8Array(5), { "content-length": "5" })
  ).json();
  expect((await call(`/meetings/${id}/complete`, "POST", { parts: [part] })).status).toBe(400);
  expect((await get(id)).status).toBe("uploading");
  // Nothing was recorded, so this skips the trash.
  await call(`/meetings/${id}`, "DELETE");
  expect(
    ((await (await call("/meetings?view=trash")).json()) as MeetingListItem[]).some((m) => m.id === id),
  ).toBe(false);
});

test("a deleted recording waits in the trash, and can be restored or removed with everything about it", async () => {
  const { id } = await upload("bye"),
    listed = async (query: string) =>
      ((await (await call(`/meetings${query}`)).json()) as MeetingListItem[]).some((m) => m.id === id);
  await settled(id);
  expect((await call(`/trash/${id}`, "DELETE")).status).toBe(404);
  expect((await call(`/meetings/${id}`, "DELETE")).status).toBe(204);
  expect((await call(`/meetings/${id}`)).status).toBe(404);
  expect((await call(`/meetings/${id}/audio`)).status).toBe(404);
  expect([
    await listed(""),
    await listed("?folder=none"),
    await listed("?q=Sounds"),
    await listed("?view=trash"),
  ]).toEqual([false, false, false, true]);
  expect((await call(`/trash/${id}/restore`, "POST")).status).toBe(204);
  expect((await get(id)).segments).toHaveLength(3);
  await call(`/meetings/${id}`, "DELETE");
  expect((await call(`/trash/${id}`, "DELETE")).status).toBe(204);
  expect(await listed("?view=trash")).toBe(false);
  expect((await env.FILES.list({ prefix: id })).objects).toEqual([]);
  expect(
    await env.DB.prepare("SELECT count(*) n FROM segments WHERE meeting_id = ?").bind(id).first("n"),
  ).toBe(0);
});

const newFolder = async (name: string, parentId: string | null = null) =>
  ((await (await call("/folders", "POST", { name, parentId })).json()) as { id: string }).id;
const folders = async () => (await (await call("/folders")).json()) as Folder[];
const inFolder = async (id: string) =>
  ((await (await call(`/meetings?folder=${id}`)).json()) as MeetingListItem[]).map((m) => m.id);

test("meetings can be uploaded into folders, moved between them, and taken out", async () => {
  const clients = await newFolder("顧客"),
    { id } = await upload("filed", { folderId: clients });
  await settled(id);
  expect(await inFolder(clients)).toEqual([id]);
  expect(await inFolder("none")).not.toContain(id);
  expect((await get(id)).folderId).toBe(clients);

  await call(`/meetings/${id}`, "PATCH", { title: "Renamed" });
  expect(await get(id)).toMatchObject({ name: "Renamed", folderId: clients });
  expect((await call(`/meetings/${id}`, "PATCH", { folderId: null })).status).toBe(204);
  expect(await get(id)).toMatchObject({ name: "Renamed", folderId: null });
  expect(await inFolder("none")).toContain(id);
  expect((await call(`/meetings/${id}`, "PATCH", { folderId: "gone" })).status).toBe(404);
});
test("deleting a folder keeps its meetings and subfolders, one level up", async () => {
  const top = await newFolder("Top"),
    mid = await newFolder("Mid", top),
    low = await newFolder("Low", mid),
    { id } = await upload("kept", { folderId: mid });
  await settled(id);
  expect((await call(`/folders/${mid}`, "DELETE")).status).toBe(204);
  expect((await get(id)).folderId).toBe(top);
  expect((await folders()).find((f) => f.id === low)!.parentId).toBe(top);
  expect((await folders()).some((f) => f.id === mid)).toBe(false);
});
test("two folders moved into each other at once do not both move", async () => {
  const a = await newFolder("A"),
    b = await newFolder("B");
  await Promise.all([
    call(`/folders/${a}`, "PATCH", { parentId: b }),
    call(`/folders/${b}`, "PATCH", { parentId: a }),
  ]);
  const both = (await folders()).filter((f) => f.id === a || f.id === b);
  expect(both.filter((f) => f.parentId === null)).toHaveLength(1);
});
test("folders cannot loop or go too deep", async () => {
  const chain = [await newFolder("1")];
  while (chain.length < MAX_FOLDER_DEPTH) chain.push(await newFolder(String(chain.length + 1), chain.at(-1)));
  expect((await call("/folders", "POST", { name: "too deep", parentId: chain.at(-1) })).status).toBe(400);
  expect((await call(`/folders/${chain[0]}`, "PATCH", { parentId: chain[3] })).status).toBe(400);
  expect((await call(`/folders/${chain[0]}`, "PATCH", { parentId: chain[0] })).status).toBe(400);
  const pair = await newFolder("pair");
  await newFolder("inside", pair);
  expect((await call(`/folders/${pair}`, "PATCH", { parentId: chain[6] })).status).toBe(400);
  expect((await call(`/folders/${pair}`, "PATCH", { parentId: chain[5] })).status).toBe(204);
  expect((await call(`/folders/${pair}`, "PATCH", { name: "moved", parentId: chain[0] })).status).toBe(204);
  expect((await folders()).find((f) => f.id === pair)).toMatchObject({
    name: "moved",
    parentId: chain[0],
    root: false,
  });
});
test("a recording is kept when its folder was deleted before the upload", async () => {
  const { id } = await upload("late", { folderId: "deleted-folder" });
  expect(await settled(id)).toMatchObject({ status: "ready", folderId: null });
});

test("minutes follow a template and a language, and keep using them", async () => {
  await call("/me", "PATCH", { minutesLanguage: "fr" });
  const { id } = await upload("templates");
  expect(asked(await settled(id))).toContain("Write everything in French");
  await call("/me", "PATCH", { minutesLanguage: null });
  const made = (await (
    await call("/templates", "POST", {
      name: "Board",
      shared: false,
      sections: [{ heading: "Votes", ask: "Who voted how" }],
    })
  ).json()) as { id: string };
  expect(((await (await call("/templates")).json()) as CustomTemplate[])[0]).toMatchObject({
    name: "Board",
    sections: [{ heading: "Votes", ask: "Who voted how" }],
  });
  await call(`/meetings/${id}/summarize`, "POST", { template: made.id });
  let m = await settled(id);
  expect([m.template, asked(m).includes("1. Votes: Who voted how"), asked(m).includes("in French")]).toEqual([
    made.id,
    true,
    true,
  ]);
  await call(`/meetings/${id}/summarize`, "POST", { template: "retro", language: null });
  m = await settled(id);
  expect(asked(m)).toContain("What went well");
  expect(asked(m)).not.toContain("in French");
  expect((await call(`/meetings/${id}/summarize`, "POST", { template: "nope" })).status).toBe(404);
  expect((await call("/templates", "POST", { name: "Empty", sections: [] })).status).toBe(400);
  expect((await call(`/templates/${made.id}`, "DELETE")).status).toBe(204);
});
test("minutes can be changed by hand, but not over someone else's change", async () => {
  const { id } = await upload("edit me"),
    before = await settled(id),
    mine = {
      title: "手直し",
      sections: [{ heading: "", blocks: [{ kind: "todo", text: "済み", segment: 1, done: true }] }],
    };
  const save = (summary: unknown, rev: number) => call(`/meetings/${id}/summary`, "PUT", { summary, rev });
  expect(await (await save(mine, before.rev)).json()).toEqual({ rev: before.rev + 1 });
  expect(await get(id)).toMatchObject({ summary: mine, edited: true, name: "手直し" });
  expect((await save({ ...mine, title: "late" }, before.rev)).status).toBe(409);
  for (const bad of [
    null,
    { title: 1, sections: [] },
    { title: "x", sections: [{ heading: "h", blocks: [{ kind: "script", text: "x", segment: null }] }] },
  ])
    expect((await save(bad, before.rev + 1)).status).toBe(400);
  expect((await get(id)).summary).toEqual(mine);
  await call(`/meetings/${id}/summarize`, "POST", {});
  expect((await settled(id)).edited).toBe(false);
});
test("minutes saved in the old format still open", async () => {
  const { id } = await upload("old format");
  await settled(id);
  await env.DB.prepare("UPDATE meetings SET summary = ? WHERE id = ?")
    .bind(
      JSON.stringify({
        title: "定例",
        overview: "概要です。",
        topics: [],
        decisions: [{ text: "決定", segment: 1 }],
        actions: [{ text: "送る", owner: "佐藤", due: "金曜", segment: 0 }],
      }),
      id,
    )
    .run();
  expect((await get(id)).summary).toEqual({
    title: "定例",
    sections: [
      { heading: "", blocks: [{ kind: "text", text: "概要です。", segment: null }] },
      { heading: "決定事項", blocks: [{ kind: "bullet", text: "決定", segment: 1 }] },
      { heading: "アクションアイテム", blocks: [{ kind: "todo", text: "佐藤：送る（金曜）", segment: 0 }] },
    ],
  });
});

test("a link to a file is copied, and other links are read by ElevenLabs", async () => {
  const from = async (url: string) => {
    const r = await call("/links", "POST", { url, language: "en" });
    expect(r.status).toBe(201);
    return settled(((await r.json()) as { id: string }).id);
  };
  let m = await from("files.test/moved");
  expect(m).toMatchObject({
    status: "ready",
    stored: true,
    contentType: "audio/mpeg",
    link: "https://files.test/moved",
  });
  expect(m.segments.at(-1)!.text).toBe("en//12");
  expect(new TextDecoder().decode(await (await call(`/meetings/${m.id}/audio`)).arrayBuffer())).toBe(
    "linked audio",
  );
  m = await from("https://youtu.be/jNQXAC9IVRw?si=tracking");
  expect(m).toMatchObject({
    status: "ready",
    stored: false,
    link: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
  });
  expect(((await (await call("/meetings")).json()) as MeetingListItem[]).length).toBeGreaterThan(0);
  expect(
    (await env.DB.prepare("SELECT filename FROM meetings WHERE id = ?").bind(m.id).first())!.filename,
  ).toBe("Me at the zoo");
  expect(await from("https://files.test/page")).toMatchObject({ status: "ready", stored: false });
  expect(await from("https://files.test/doc")).toMatchObject({
    status: "failed",
    error: "This link does not lead to an audio or video file.",
  });
  expect(await from("https://files.test/secret.mp3")).toMatchObject({
    status: "failed",
    error: "The link could not be opened (403). Check that anyone can open it without signing in.",
  });
  expect(await from("https://files.test/page?private")).toMatchObject({
    status: "failed",
    error: "No audio or video was found behind this link. Check that anyone can open it without signing in.",
  });
  expect(await from("https://files.test/inside")).toMatchObject({
    status: "failed",
    error: "This link leads somewhere that cannot be opened.",
  });
  expect((await call("/links", "POST", { url: "http://localhost:8787/x.mp3", language: "en" })).status).toBe(
    400,
  );
  expect((await call(`/meetings/${m.id}/transcribe`, "POST", { language: "ja" })).status).toBe(202);
  expect((await settled(m.id)).segments.at(-1)!.text).toBe("ja//43");
});
test("a browser gets an address for live transcription, without the key", async () => {
  const { url } = (await (await call("/live", "POST", { language: "ja+en" })).json()) as { url: string };
  expect(url).toBe(
    "wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=scribe_v3_live&audio_format=pcm_16000&commit_strategy=vad&token=once&language_code=ja&secondary_languages=en",
  );
});
test("the workspace default applies only when a project is created", async () => {
  const auto = async (id: string) =>
    ((await (await call(`/projects/${id}/knowledge`)).json()) as { auto: boolean }).auto;
  const first = await newFolder("First");
  expect(await auto(first)).toBe(true);
  expect((await call("/workspace", "PATCH", { knowledgeAuto: "false" })).status).toBe(400);
  expect((await call("/workspace", "PATCH", { knowledgeAuto: false })).status).toBe(204);
  const second = await newFolder("Second");
  expect(await auto(second)).toBe(false);
  expect(await auto(first)).toBe(true);
  expect((await call("/workspace", "PATCH", { knowledgeAuto: true })).status).toBe(204);
  expect(await auto(second)).toBe(false);
  expect(await auto(await newFolder("Third"))).toBe(true);
});

test("the workspace has a name, a logo and settings", async () => {
  await call("/workspace", "PATCH", { name: " Acme ", recordVideo: true });
  await call("/workspace/logo", "PUT", new Uint8Array([1, 2]), {
    "content-type": "image/png",
    "content-length": "2",
  });
  const { workspace } = (await (await call("/session")).json()) as Session;
  expect(workspace).toEqual({
    name: "Acme",
    logo: expect.any(Number),
    newRecords: "everyone",
    recordVideo: true,
    knowledgeAuto: true,
    publicLinks: false,
  });
  expect((await call("/workspace/logo")).headers.get("content-type")).toBe("image/png");
  await call("/workspace/logo", "DELETE");
  expect((await call("/workspace/logo")).status).toBe(404);
  expect((await call("/workspace", "PATCH", { name: "" })).status).toBe(400);
});

test("the vocabulary reaches the speech recognition, which works without it if need be", async () => {
  const words = async () => (await (await call("/vocabulary")).json()) as VocabularyWord[];
  expect(
    await (await call("/vocabulary", "POST", { words: ["OpenMimi", "売上高", "openmimi"] })).json(),
  ).toEqual({ added: 2 });
  expect((await words()).map((w) => w.word)).toEqual(["OpenMimi", "売上高"]);
  expect((await call("/vocabulary", "POST", { words: ["one two three four five six"] })).status).toBe(400);
  let m = await settled((await upload("vocabulary")).id);
  expect(m.segments.at(-1)!.text.split("/").slice(3).sort()).toEqual(["OpenMimi", "売上高"]);
  const first = (await words())[0]!;
  expect((await call(`/vocabulary/${first.id}`, "PUT", { word: "売上高" })).status).toBe(409);
  expect((await call(`/vocabulary/${first.id}`, "PUT", { word: "REFUSED" })).status).toBe(204);
  m = await settled((await upload("no words")).id);
  expect(m.segments.at(-1)!.text).toBe("ja/en/8");
  for (const w of await words()) await call(`/vocabulary/${w.id}`, "DELETE");
  expect(await words()).toEqual([]);
});
test("a transcript can be translated, and corrected lines are translated again", async () => {
  const { id } = await upload("translate"),
    path = `/meetings/${id}/translations/fr`;
  await settled(id);
  const translated = () =>
    vi.waitFor(
      async () => {
        const t = (await (await call(path)).json()) as Translation;
        expect(t.status).not.toBe("working");
        return t;
      },
      { timeout: 8000, interval: 50 },
    );
  expect((await call(path, "POST")).status).toBe(202);
  expect(await translated()).toEqual({
    language: "fr",
    status: "ready",
    error: null,
    missing: 0,
    at: expect.any(Number),
    lines: { 0: "French: リリースは金曜日です。", 1: "French: Sounds good.", 2: "French: ja/en/9" },
  });
  await call(`/meetings/${id}/segments/1`, "PATCH", { text: "Sounds bad." });
  expect((await get(id)).translations).toEqual([
    { language: "fr", status: "ready", error: null, missing: 1, at: expect.any(Number) },
  ]);
  await call(path, "POST");
  expect((await translated()).lines[1]).toBe("French: Sounds bad.");
  // Again: every line is sent once more, not only the missing ones.
  await env.DB.prepare("UPDATE translated SET text = 'Old' WHERE meeting_id = ?").bind(id).run();
  await call(path, "POST");
  expect((await translated()).lines[0]).toBe("Old");
  await call(`${path}?again=1`, "POST");
  expect((await translated()).lines[0]).toBe("French: リリースは金曜日です。");
  await call(`/meetings/${id}/segments/2`, "PATCH", { text: "UNTRANSLATABLE" });
  await call(path, "POST");
  expect(await translated()).toMatchObject({
    status: "failed",
    error: "The AI server returned 400: Too hard",
    missing: 1,
  });
  expect((await call(`/meetings/${id}/translations/xx`, "POST")).status).toBe(400);
  await call(path, "DELETE");
  expect((await get(id)).translations).toEqual([]);
});

test("records and folders can be starred", async () => {
  const f = await newFolder("Starred one"),
    { id } = await upload("star");
  await settled(id);
  for (const path of [`/folders/${f}/star`, `/meetings/${id}/star`]) {
    await call(path, "PUT");
    expect((await call(path, "PUT")).status).toBe(204);
  }
  expect((await folders()).find((x) => x.id === f)!.starred).toBe(true);
  expect(
    ((await (await call("/meetings?view=starred")).json()) as MeetingListItem[]).map((m) => m.id),
  ).toEqual([id]);
  await call(`/meetings/${id}/star`, "DELETE");
  expect((await get(id)).starred).toBe(false);
});
test("a shared password has no personal accounts, so nothing can be shared or hidden", async () => {
  const f = await newFolder("Open"),
    session = (await (await call("/session")).json()) as Session;
  expect(session).toMatchObject({ accounts: false, me: { id: "everyone", email: null } });
  expect((await call(`/folders/${f}/sharing`, "PATCH", { everyone: 0 })).status).toBe(403);
  expect((await call("/me", "PATCH", { name: "Me" })).status).toBe(403);
});

test("minutes come from OpenAI when no other server is set", async () => {
  const lines = [{ idx: 0, speaker: "speaker_0", start: 0, end: 1, text: "金曜日です。" }];
  await expect(
    summarize(
      { ...env, OPENAI_BASE_URL: "", SUMMARY_MODEL: "" },
      { kind: "minutes", user: null },
      lines,
      {},
      { template: null, language: null, background: null },
    ),
  ).resolves.toMatchObject({ title: "リリース会議" });
});

test("saved minutes keep language-specific edits and reject stale revisions", async () => {
  const { id } = await upload("some audio");
  const initial = await settled(id);
  const save = (language: string | null, rev: number, title: string) =>
    call(`/meetings/${id}/summary`, "PUT", { language, rev, summary: { ...initial.summary!, title } });
  expect((await save(null, initial.rev, "Original notes")).status).toBe(200);
  expect((await call(`/meetings/${id}/summarize`, "POST", { language: "ja" })).status).toBe(202);
  const ja = await settled(id);
  expect(ja.minutesLanguage).toBe("ja");
  expect(ja.versions?.[""]).toMatchObject({ edited: true, summary: { title: "Original notes" } });
  expect((await save("ja", ja.rev, "日本語")).status).toBe(200);
  expect((await save(null, ja.rev, "Stale")).status).toBe(409);
  expect((await save(null, ja.rev + 1, "New original")).status).toBe(200);
  expect((await save("de", ja.rev + 2, "Missing")).status).toBe(409);
  expect(await get(id)).toMatchObject({
    summary: { title: "日本語" },
    versions: { "": { summary: { title: "New original" } } },
  });
  await call(`/meetings/${id}/summarize`, "POST", { language: "en" });
  expect((await settled(id)).versions?.ja?.summary.title).toBe("日本語");
  await call(`/meetings/${id}/transcribe`, "POST", { language: "en" });
  expect((await settled(id)).versions).toEqual({});
});

test("a failed language request preserves the last saved minutes and their language", async () => {
  const { id } = await upload("some audio");
  const before = await settled(id);
  await env.DB.prepare("UPDATE segments SET text = '/400000' WHERE meeting_id = ? AND idx = 0")
    .bind(id)
    .run();
  expect((await call(`/meetings/${id}/summarize`, "POST", { language: "de" })).status).toBe(202);
  const after = await settled(id);
  expect(after.error).toContain("Bad key");
  expect(after).toMatchObject({
    summary: before.summary,
    rev: before.rev,
    minutesLanguage: before.minutesLanguage,
    versions: {},
  });
});

test("shared-password sessions manage the same recorder and mutations always require CSRF protection", async () => {
  const path = "/recorders/connections";
  const other = (await login("correct horse", "3.3.3.3")).headers.get("set-cookie")!.split(";")[0]!;
  const created = await call(path, "POST", { label: "Shared", provider: "clip", paths: ["clip-usb"] });
  expect(created.status).toBe(201);
  expect(created.headers.get("Cache-Control")).toBe("private, no-store");
  const { connection } = (await created.json()) as { connection: { id: string; revision: number } };
  const target = path + "/" + connection.id;
  for (const [method, route] of [
    ["POST", path],
    ["PATCH", target],
    ["DELETE", target],
    ["POST", target + "/test"],
    ["POST", target + "/rotate-webhook"],
    ["POST", target + "/bridge-token"],
    ["DELETE", target + "/bridge-token"],
  ] as const) {
    const r = await exports.default.fetch(
      new Request("https://mimi.test/api" + route, { method, headers: { cookie: other } }),
    );
    expect(r.status).toBe(400);
  }
  expect((await call("/recorders")).headers.get("cache-control")).toBe("private, no-store");
  const edit = await call(target, "PATCH", { label: "Renamed" }, { cookie: other });
  expect(edit.status).toBe(200);
  const { connection: updated } = (await edit.json()) as { connection: typeof connection };
  expect(
    await env.DB.prepare("SELECT label,user_id FROM recorder_connections WHERE id=?")
      .bind(connection.id)
      .first(),
  ).toEqual({ label: "Renamed", user_id: "everyone" });
  expect((await call(target, "DELETE", undefined, { "If-Match": `"${connection.revision}"` })).status).toBe(
    409,
  );
  expect(
    (await call(target, "DELETE", undefined, { cookie: other, "If-Match": `"${updated.revision}"` })).status,
  ).toBe(204);
});

test("new audio can add the other transcript language and keep both minutes versions", async () => {
  expect((await call("/me", "PATCH", { autoTranslate: "ja" })).status).toBe(400);
  expect((await call("/me", "PATCH", { autoTranslate: true, bilingualMinutes: true })).status).toBe(204);
  try {
    for (const [language, source, target] of [
      ["ja", "ja", "en"],
      ["en", "en", "ja"],
      ["ja+en", "ja", "en"],
    ] as const) {
      const { id } = await upload("paired", { language });
      const m = await settled(id);
      expect(m.status).toBe("ready");
      expect(m.error).toBeFalsy();
      expect(m.minutesLanguage).toBe(source);
      const translated = m.versions?.[target]?.summary;
      expect(translated?.title).toBe((target === "en" ? "English: " : "Japanese: ") + m.summary!.title);
      const links = (summary: NonNullable<Meeting["summary"]>) =>
        summary.sections.map((s) => s.blocks.map((b) => [b.kind, b.segment]));
      expect(links(translated!)).toEqual(links(m.summary!));
      expect(m.segments[0]?.text).toContain("リリース");
      expect(m.translations.map((t) => t.language)).toEqual([target]);
      await vi.waitFor(async () => {
        const t = (await (await call(`/meetings/${id}/translations/${target}`)).json()) as Translation;
        expect(t.status).toBe("ready");
        expect(t.lines[0]).toContain(target === "en" ? "English:" : "Japanese:");
      });
    }
  } finally {
    await call("/me", "PATCH", { autoTranslate: null, bilingualMinutes: null });
  }
});

test("a failed second language leaves the original minutes available without transcript translation", async () => {
  await call("/me", "PATCH", { bilingualMinutes: true });
  try {
    const { id } = await upload("x".repeat(400001), { language: "en" });
    const m = await settled(id);
    expect(m.status).toBe("ready");
    expect(m.error).toContain("second minutes language");
    expect(m.minutesLanguage).toBe("en");
    expect(asked(m)).toContain("Write everything in English");
    expect(m.translations).toEqual([]);
    expect(m.versions).toEqual({});
  } finally {
    await call("/me", "PATCH", { bilingualMinutes: null });
  }
});
