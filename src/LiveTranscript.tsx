import { useEffect, useRef } from "react";
import { clock } from "../shared/transcript";
import type { Live } from "./live";
import { T } from "./prefs";

type Props = { live: Live; seconds: number; showSpinner?: boolean };

export function LiveTranscript({ live, seconds, showSpinner = false }: Props) {
  const feed = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const log = feed.current;
    if (follow.current && log) log.scrollTop = log.scrollHeight;
  }, [live]);
  return (
    <div
      className="live-feed"
      role="log"
      tabIndex={0}
      aria-label={T("Live transcript", "リアルタイム文字起こし")}
      ref={feed}
      onScroll={(e) => {
        const b = e.currentTarget;
        follow.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40;
      }}
    >
      {live.lines.map((l, i) => (
        <p key={i}>
          <time>{clock(l.at)}</time>
          <span>{l.text}</span>
        </p>
      ))}
      {live.partial && (
        <p className="partial">
          <time>{clock(seconds)}</time>
          <span>{live.partial}</span>
        </p>
      )}
      {live.state === "failed" ? (
        <p className="problem" role="alert">
          {T(
            `The live transcript stopped. ${live.problem} The recording continues and is transcribed in full afterwards.`,
            `リアルタイム文字起こしが停止しました。${live.problem} 録音は続いており、終了後にすべて文字起こしされます。`,
          )}
        </p>
      ) : live.state === "connecting" ? (
        <p className="hint">
          {showSpinner && <span className="spin" aria-hidden="true" />}
          {T("Connecting…", "接続しています…")}
        </p>
      ) : (
        !live.lines.length &&
        !live.partial &&
        live.state === "on" && (
          <p className="hint">
            {T(
              "Listening. Words appear here as people speak.",
              "聞き取り中です。話した内容がここに表示されます。",
            )}
          </p>
        )
      )}
    </div>
  );
}
