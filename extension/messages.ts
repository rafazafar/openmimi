import type { Language } from "../shared/meetings";

/** What somebody chose before starting. */
export type Choice = { name: string; language: Language; folder: string | null; mic: boolean };
/** The hidden page records and uploads, so it alone knows how things are. No reply from it means nothing is going on. */
export type State =
  | { at: "idle" }
  | {
      at: "recording";
      name: string;
      seconds: number;
      /** Loudness right now, 0 to 1. */ level: number;
      paused: boolean;
      warnings: string[];
      /** Nothing was heard from the tab so far. */ silent: boolean;
    }
  | { at: "uploading"; name: string; fraction: number }
  | { at: "failed"; problem: string };

/** What the toolbar button shows. "alert" means that something needs a look. */
export type Badge = "recording" | "paused" | "uploading" | "alert" | "idle";
type ToRecorder = { to: "recorder" } & (
  | { do: "start"; stream: string; choice: Choice }
  | { do: "send"; id: string }
  | {
      do:
        | "state"
        | "giveUp"
        | "listen"
        | "words"
        | "unsent"
        | "pause"
        | "resume"
        | "finish"
        | "discard"
        | "dismiss";
    }
);
type ToBackground = { to: "background" } & (
  | { do: "start"; tab: number; choice: Choice }
  | { do: "send"; id: string }
  | { do: "badge"; at: Badge }
  | {
      do: "done";
      /** The page to show. */ open?: string;
      /** Recordings that are still only in this browser. */ unsent: number;
    }
  | { do: "later" }
);
export type Message = ToRecorder | ToBackground;
/** A problem to show, or nothing when it worked. */
export type Reply = { problem?: string };

export const tell = <T = Reply>(m: Message) =>
  chrome.runtime.sendMessage<Message, T | undefined>(m).catch(() => undefined);
/** Answers messages for one part of the extension. */
export const answer = <W extends Message["to"]>(
  who: W,
  run: (m: Extract<Message, { to: W }>) => Promise<unknown>,
) =>
  chrome.runtime.onMessage.addListener((m: Message, sender, reply) => {
    if (m.to !== who || sender.id !== chrome.runtime.id) return;
    run(m as Extract<Message, { to: W }>).then(reply, (e: unknown) =>
      reply({ problem: e instanceof Error ? e.message : String(e) } satisfies Reply),
    );
    return true;
  });
