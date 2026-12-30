import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { SpeakerPerson } from "../shared/accounts";
import { matchCalendarRule, type CalendarRule } from "../shared/calendar";
import type { KnowledgeHit } from "../shared/knowledge";
import type { Meeting, MeetingListItem } from "../shared/meetings";
import { safeWebhook, type Flow } from "../shared/rules";
import { exportMinutes } from "../shared/transcript";
import { person, serveKeys } from "./people";

beforeAll(() => {
  serveKeys();
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const a = person("alice@example.com"),
  b = person("bob@example.com");

const read = async <T>(r: Promise<Response> | Response) => (await r).json() as Promise<T>;

async function seedMeeting(
  owner: string,
  opts: {
    title: string;
    folderId?: string | null;
    everyone?: number;
    segments?: { idx: number; speaker: string; start: number; end: number; text: string }[];
    summary?: object | null;
  },
) {
  const id = crypto.randomUUID(),
    now = Date.now();
  await env.DB.prepare(
    "INSERT INTO meetings (id, filename, title, language, status, upload_id, content_type, size, duration, created_at, folder_id, owner_id, everyone, summary) VALUES (?, 'a.mp3', ?, 'en', 'ready', '', 'audio/mpeg', 10, 120, ?, ?, ?, ?, ?)",
  )
    .bind(
      id,
      opts.title,
      now,
      opts.folderId ?? null,
      owner,
      opts.everyone ?? 2,
      opts.summary ? JSON.stringify(opts.summary) : null,
    )
    .run();
  for (const s of opts.segments ?? [])
    await env.DB.prepare(
      "INSERT INTO segments (meeting_id, idx, speaker, start, end, text) VALUES (?, ?, ?, ?, ?, ?)",
    )
      .bind(id, s.idx, s.speaker, s.start, s.end, s.text)
      .run();
  return id;
}

test("exportMinutes outputs clean minutes without transcript lines and safeWebhook rejects private URLs", () => {
  const md = exportMinutes(
    {
      id: "m1",
      name: "Weekly sync",
      createdAt: Date.UTC(2026, 11, 27),
      summary: {
        title: "Weekly sync",
        sections: [
          {
            heading: "Action items",
            blocks: [{ kind: "todo", text: "Ship release", segment: 0 }],
          },
        ],
      },
    },
    "https://mimi.example.com",
  );
  expect(md).toContain("# Weekly sync");
  expect(md).toContain("https://mimi.example.com/m/m1");
  expect(md).toContain("- [ ] Ship release");
  expect(md).not.toContain("## Transcript");

  expect(safeWebhook("https://hooks.slack.com/services/T0/B0/XYZ")).toBe(
    "https://hooks.slack.com/services/T0/B0/XYZ",
  );
  expect(safeWebhook("http://hooks.slack.com/services/T0/B0/XYZ")).toBeNull();
  expect(safeWebhook("https://localhost/hook")).toBeNull();
  expect(safeWebhook("https://127.0.0.1/hook")).toBeNull();
  expect(safeWebhook("https://10.0.0.5/hook")).toBeNull();
  expect(safeWebhook("https://api.internal/hook")).toBeNull();
});

test("automation rules accept public HTTPS webhooks and reject unsafe URLs", async () => {
  const base: Flow = {
    kind: "flow",
    inside: null,
    words: [],
    media: "any",
    spoken: null,
    folder: null,
    minutes: false,
    template: null,
    minutesLanguage: null,
    translate: null,
  };
  const ok = await a("/rules", "POST", {
    name: "Slack recap",
    body: { ...base, webhook: "https://hooks.slack.com/services/T1/B1/SECRET" },
  });
  expect(ok.status).toBe(201);
  const bad = await a("/rules", "POST", {
    name: "Private hook",
    body: { ...base, webhook: "https://127.0.0.1/steal" },
  });
  expect(bad.status).toBe(400);
});

test("Quick Find returns matchAt timestamps, searches minutes, filters by folder and speaker, and searches knowledge", async () => {
  const me = await read<{ me: { id: string } }>(a("/session"));
  const p1 = (await read<{ id: string }>(a("/folders", "POST", { name: "Alpha Project" }))).id;
  const p2 = (await read<{ id: string }>(a("/folders", "POST", { name: "Private Project", private: true })))
    .id;

  const m1 = await seedMeeting(me.me.id, {
    title: "Roadmap review",
    folderId: p1,
    segments: [
      { idx: 0, speaker: "speaker_0", start: 12.4, end: 18, text: "Opening hello" },
      { idx: 1, speaker: "speaker_1", start: 94.7, end: 102, text: "We should ship the zephyr milestone" },
    ],
    summary: {
      title: "Roadmap review",
      sections: [
        { heading: "Decisions", blocks: [{ kind: "bullet", text: "Adopt quartz engine", segment: 1 }] },
      ],
    },
  });
  await a(`/meetings/${m1}/speakers/speaker_1`, "PUT", { name: "Kenji Sato" });

  // Transcript match includes exact segment start timestamp
  const byWord = await read<MeetingListItem[]>(a("/meetings?q=zephyr"));
  expect(byWord.find((m) => m.id === m1)).toMatchObject({ matchAt: 94.7, matchSpeaker: "Kenji Sato" });

  // Minutes-only match still finds the meeting
  const byMinutes = await read<MeetingListItem[]>(a("/meetings?q=quartz"));
  expect(byMinutes.find((m) => m.id === m1)).toMatchObject({ matchAt: null, matchSpeaker: null });

  // Speaker filter + folder filter narrow results cleanly
  const bySpeaker = await read<MeetingListItem[]>(a(`/meetings?speaker=Kenji&folder=${p1}`));
  expect(bySpeaker.map((m) => m.id)).toEqual([m1]);
  const wrongSpeaker = await read<MeetingListItem[]>(a(`/meetings?speaker=Nobody&folder=${p1}`));
  expect(wrongSpeaker).toEqual([]);

  // Seed knowledge entries on public and private projects and search via GET /api/knowledge
  const k1 = await read<{ rev: number }>(a(`/projects/${p1}/knowledge`));
  await a(`/projects/${p1}/knowledge`, "POST", {
    op: "save",
    rev: k1.rev,
    fact: {
      kind: "action",
      title: "Publish zephyr changelog",
      detail: "Before Friday",
      owner: "Kenji",
      due: "2026-12-30",
      status: "open",
    },
  });
  const k2 = await read<{ rev: number }>(a(`/projects/${p2}/knowledge`));
  await a(`/projects/${p2}/knowledge`, "POST", {
    op: "save",
    rev: k2.rev,
    fact: {
      kind: "decision",
      title: "Secret zephyr pricing",
      detail: "",
      owner: "",
      due: "",
      status: "open",
    },
  });

  const aHits = await read<KnowledgeHit[]>(a("/knowledge?q=zephyr"));
  expect(aHits.map((h) => h.title).sort()).toEqual(["Publish zephyr changelog", "Secret zephyr pricing"]);
  // Bob cannot see Alice's private project knowledge
  const bHits = await read<KnowledgeHit[]>(b("/knowledge?q=zephyr"));
  expect(bHits.map((h) => h.title)).toEqual(["Publish zephyr changelog"]);
});

test("workspace People list links speakers across meetings and cascades renames", async () => {
  const me = await read<{ me: { id: string } }>(a("/session"));
  const m1 = await seedMeeting(me.me.id, {
    title: "Standup 1",
    segments: [{ idx: 0, speaker: "speaker_0", start: 0, end: 5, text: "Hi" }],
  });
  const m2 = await seedMeeting(me.me.id, {
    title: "Standup 2",
    segments: [{ idx: 0, speaker: "speaker_2", start: 0, end: 5, text: "Hello again" }],
  });

  expect((await a(`/meetings/${m1}/speakers/speaker_0`, "PUT", { name: "Mina Tanaka" })).status).toBe(204);
  expect((await a(`/meetings/${m2}/speakers/speaker_2`, "PUT", { name: "mina tanaka" })).status).toBe(204);

  const list = await read<SpeakerPerson[]>(a("/speaker-people"));
  const mina = list.find((p) => p.name === "Mina Tanaka");
  expect(mina).toBeDefined();
  expect(mina!.meetings).toBe(2);

  // Renaming the person cascades across every linked meeting
  expect((await a(`/speaker-people/${mina!.id}`, "PATCH", { name: "Mina Suzuki" })).status).toBe(204);
  expect((await read<Meeting>(a(`/meetings/${m1}`))).speakers.speaker_0).toBe("Mina Suzuki");
  expect((await read<Meeting>(a(`/meetings/${m2}`))).speakers.speaker_2).toBe("Mina Suzuki");

  // Deleting from People keeps past meeting speaker labels intact
  expect((await a(`/speaker-people/${mina!.id}`, "DELETE")).status).toBe(204);
  expect((await read<Meeting>(a(`/meetings/${m1}`))).speakers.speaker_0).toBe("Mina Suzuki");
});

test("calendar routing rules and per-event auto-join persist and match titles", async () => {
  const project = (await read<{ id: string }>(a("/folders", "POST", { name: "Client Beta" }))).id;
  const created = await a("/calendar/rules", "POST", {
    pattern: "Client Beta",
    folderId: project,
    mode: "bot",
  });
  expect(created.status).toBe(201);
  const { id } = await read<{ id: string }>(created);

  const rules = await read<CalendarRule[]>(a("/calendar/rules"));
  expect(rules.some((r) => r.id === id && r.folderId === project && r.mode === "bot")).toBe(true);
  expect(matchCalendarRule("Weekly CLIENT BETA sync", rules)?.id).toBe(id);
  expect(matchCalendarRule("Unrelated lunch", rules)).toBeNull();

  expect((await a(`/calendar/rules/${id}`, "PATCH", { mode: "remind" })).status).toBe(204);
  expect((await read<CalendarRule[]>(a("/calendar/rules"))).find((r) => r.id === id)?.mode).toBe("remind");

  expect(
    (await a("/calendar/autojoin", "PUT", { eventId: "google:evt123", enabled: true, folderId: project }))
      .status,
  ).toBe(204);

  expect((await a(`/calendar/rules/${id}`, "DELETE")).status).toBe(204);
});

test("Home filters each view by the project and its subfolders without granting access", async () => {
  const { me } = await read<{ me: { id: string } }>(a("/session"));
  const project = await read<{ id: string }>(a("/folders", "POST", { name: "Research", private: true }));
  const sub = await read<{ id: string }>(a("/folders", "POST", { name: "Interviews", parentId: project.id }));
  const nested = await seedMeeting(me.id, { title: "Interview", folderId: sub.id });
  const root = await seedMeeting(me.id, { title: "Overview", folderId: project.id });
  const loose = await seedMeeting(me.id, { title: "Inbox" });
  await a(`/meetings/${nested}/star`, "PUT");
  await a(`/meetings/${loose}/star`, "PUT");
  const list = async (view: string, id: string) =>
    (await read<MeetingListItem[]>(a(`/meetings?view=${view}&project=${id}`))).map((m) => m.id);
  expect((await list("recent", project.id)).sort()).toEqual([nested, root].sort());
  expect(await list("starred", project.id)).toEqual([nested]);
  expect(await list("starred", "none")).toEqual([loose]);
  expect((await b(`/meetings?view=recent&project=${project.id}`)).status).toBe(404);
});
