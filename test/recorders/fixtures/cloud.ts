// Synthetic vendor-shaped data. Times are seconds relative to start, dates include their offset.
export const conversation = {
  id: "call-1",
  language: "ja",
  started_at: "2025-01-10T09:30:00+09:00",
  finished_at: "2025-01-10T09:31:00+09:00",
  transcript_segments: [{ speakerId: 0, speaker_name: "Alice", text: "おはよう", start: 1, end: 2 }],
  structured: {
    title: "Standup",
    overview: "出荷の予定",
    action_items: [{ description: "Check release", completed: true }],
  },
};
export const pocketHook = {
  event: "summary.completed",
  user: { id: "test-user" },
  recording: { id: "test-id", title: "Planning", recordingAt: "2025-01-10T01:00:00Z", duration: 30 },
  transcript: [{ speaker: "a", speakerName: "Sam", text: "Let's ship.", start: 0, end: 1 }],
  summarizations: {
    first: {
      v2: {
        summary: { markdown: "# Plan\n- Friday", bulletPoints: ["Friday"] },
        actionItems: { actionItems: [{ text: "Notify QA" }] },
      },
    },
  },
};
export const local = {
  kind: "sessions",
  externalId: "abc",
  title: "Local notes",
  language: "en",
  createdAt: 1736470800000,
  segments: [{ text: "An untimed paragraph.", speaker: "bob" }],
  speakers: { bob: "Bob" },
};
export const summary = {
  title: "Notes",
  sections: [{ heading: "Plan", blocks: [{ kind: "bullet", text: "Friday", segment: null }] }],
};
