import { session, user } from "../factories/user.mjs";
export function homeFixtures() {
  const me = user({ id: "1", name: "Alex", picture: null });
  return {
    "/api/runners/meet": { status: "available" },
    "/api/session": session({
      accounts: true,
      calendars: ["google"],
      me,
      workspace: { name: "Studio", logo: null },
    }),
    "/api/people": [me],
    "/api/calendar": { accounts: [{ provider: "google", state: "ok" }], events: [] },
    "/api/usage": { bytes: 24890000000, seconds: 105480, meetings: 47 },
    "/api/folders": [{ id: "project", name: "Design", root: true, starred: true, parentId: null, level: 2 }],
    "/api/meetings": ["Product review", "Weekly planning", "Team sync"].map((name, i) => ({
      id: String(i),
      name,
      folderId: "project",
      ownerId: me.id,
      status: "ready",
      contentType: "audio/webm",
      duration: 2350 - i * 534,
      createdAt: Date.now() - i * 86400000,
      level: 2,
    })),
    "/api/recorders": { sources: [], adapters: [] },
  };
}
