import type { AskEvent, Chat, ChatItem } from "../../shared/ask";
import { unreachable, call, read } from "./transport";

export const askApi = {
  chats: (meeting: string | null) => read<ChatItem[]>(meeting ? `/chats?meeting=${meeting}` : "/chats"),
  chat: (id: string) => read<Chat>(`/chats/${id}`),
  removeChat: (id: string) => call(`/chats/${id}`, "DELETE"),
  /** Asks the AI, and reports the answer piece by piece. */
  ask: async (
    q: { question: string; chat?: string; meeting?: string; folder?: string; today: string },
    onEvent: (e: AskEvent) => void,
    signal: AbortSignal,
  ) => {
    const reader = (await call("/ask", "POST", q, signal))
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let waiting = "",
      ended = false;
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw unreachable();
      });
      if (done) break;
      const parts = (waiting + value).split("\n\n");
      waiting = parts.pop()!;
      for (const p of parts) {
        const e = JSON.parse(p.slice(6)) as AskEvent;
        ended ||= e.type === "done" || e.type === "error";
        onEvent(e);
      }
    }
    if (!ended) throw unreachable();
  },
};
