import { answer, type Reply, tell } from "./messages";

const isOpen = async () => (await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] })).length > 0;
/** One thing at a time, so the hidden page is never opened twice or closed under a new recording. */
let turn: Promise<unknown> = Promise.resolve();
const next = <T>(job: () => Promise<T>) => { const p = turn.then(job); turn = p.catch(() => undefined); return p; };
/** Recording goes on in here when the popup closes, the tab moves to another page and Chrome puts this worker to sleep. */
const open = async () => { if (!(await isOpen())) await chrome.offscreen.createDocument({ url: "recorder.html", reasons: [chrome.offscreen.Reason.USER_MEDIA], justification: "Records the tab and the microphone, and uploads the recording." }); };

const BADGES = { recording: ["REC", "#c93f35"], paused: ["II", "#69727c"], uploading: ["…", "#2272da"], failed: ["!", "#c26410"], idle: ["", "#69727c"] } as const;
async function badge(at: keyof typeof BADGES) {
  const [text, color] = BADGES[at];
  await Promise.all([chrome.action.setBadgeText({ text }), chrome.action.setBadgeBackgroundColor({ color }), chrome.action.setBadgeTextColor({ color: "#ffffff" })]);
}

answer("background", async (m): Promise<Reply> => {
  switch (m.do) {
    case "start": return next(async () => {
      await open();
      const stream = await chrome.tabCapture.getMediaStreamId({ targetTabId: m.tab });
      return (await tell({ to: "recorder", do: "start", stream, choice: m.choice })) ?? { problem: "The recorder did not start." };
    });
    case "send": return next(async () => { await open(); return (await tell({ to: "recorder", do: "send", id: m.id })) ?? {}; });
    case "badge": await badge(m.at); return {};
    case "done":
      await badge("idle");
      if (m.open) await chrome.tabs.create({ url: m.open });
      void next(async () => { const s = await tell<{ at: string }>({ to: "recorder", do: "state" }); if (s?.at === "idle") await chrome.offscreen.closeDocument(); });
      return {};
  }
});

chrome.runtime.onInstalled.addListener(({ reason }) => { if (reason === "install") void chrome.runtime.openOptionsPage(); });
// A crash or a restart of Chrome can leave the last badge behind.
chrome.runtime.onStartup.addListener(() => void badge("idle"));
// Listening for this keeps Chrome from replacing the extension in the middle of a recording. It then waits for the next start of Chrome.
chrome.runtime.onUpdateAvailable.addListener(() => void next(async () => { if (!(await isOpen())) chrome.runtime.reload(); }));
