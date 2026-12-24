/** A record an answer refers to. `n` is the number it goes by in the text, as in [2@3:12]: record 2, at 3:12. */
export type Source = { n: number; id: string; name: string };
export type ChatMessage = { role: "user" | "assistant"; content: string; sources: Source[] };
export type ChatItem = {
  id: string;
  title: string;
  updatedAt: number;
  /** The project it is about. */ folderId: string | null;
};
export type Chat = ChatItem & { meetingId: string | null; messages: ChatMessage[] };
/** What the server sends while it answers. */
export type AskEvent =
  | { type: "chat"; id: string; title: string }
  | { type: "reading"; records: number }
  | { type: "text"; text: string }
  | { type: "done"; sources: Source[] }
  | { type: "error"; error: string };

export const CITE = /\[(\d+)@((?:\d+:)?\d+:\d\d)\]/g;
export const seconds = (clock: string) => clock.split(":").reduce((s, x) => s * 60 + Number(x), 0);
export const MAX_QUESTION = 4000;
