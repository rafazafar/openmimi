import { type CSSProperties, useMemo, useState } from "react";
import { INSIGHT_KINDS, talk } from "../shared/insights";
import { lineOf } from "../shared/notes";
import { clock, speakerName } from "../shared/transcript";
import type { Meeting } from "../shared/meetings";
import { meetingsApi } from "./api/meetings";
import { T, words } from "./prefs";
import { useApp } from "./store";
import { Face, Icon, type IconName } from "./ui";

const KIND = (): Record<(typeof INSIGHT_KINDS)[number], [IconName, string]> => ({
  highlight: ["star", T("Highlights", "注目点")],
  question: ["help", T("Open questions", "未回答の質問")],
  risk: ["alert", T("Risks", "リスク")],
  suggestion: ["spark", T("Suggestions", "提案")],
});
const percent = (x: number) => `${Math.round(x * 100)}%`;

/** Talk time per speaker, measured from the transcript, and what the AI noticed. */
export function InsightsPanel({
  m,
  tone,
  edits,
  onSeek,
  run,
}: {
  m: Meeting;
  tone: (speaker: string) => number;
  edits: boolean;
  onSeek: (t: number) => void;
  run: (job: Promise<unknown>) => Promise<boolean>;
}) {
  const { session } = useApp(),
    t = useMemo(() => talk(m.segments, m.duration), [m.segments, m.duration]),
    [open, setOpen] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  if (!m.segments.length)
    return (
      <p className="hint pad">
        {T(
          "Insights appear here once the transcript is ready.",
          "文字起こしが完了すると、分析がここに表示されます。",
        )}
      </p>
    );
  const bar = (spans: [number, number][], className: string) => (
    <span className={`track ${className}`} aria-hidden="true">
      {spans.map(([a, b], i) => (
        <i
          key={i}
          style={{ left: `${(a / t.total) * 100}%`, width: `max(1.500px, ${((b - a) / t.total) * 100}%)` }}
        />
      ))}
    </span>
  );
  const generate = async () => {
    setBusy(true);
    await run(meetingsApi.insights(m.id));
    setBusy(false);
  };
  return (
    <div className="insights">
      <section>
        <h3>{T("Talk time", "発言時間")}</h3>
        <div className="talk quiet">
          <p>
            <b>{T("Total silence", "無音の合計")}</b>
            <span>
              {clock(t.silence)} · {percent(t.silence / (t.total || 1))}
            </span>
          </p>
          {bar(t.quiet, "hatched")}
        </div>
        {t.speakers.map((s) => {
          const name = speakerName(m.speakers, s.speaker, words()),
            on = open === s.speaker;
          return (
            <div key={s.speaker} className={`talk tone-${tone(s.speaker)}`}>
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : s.speaker)}>
                <Face />
                <b>{name}</b>
                <span>
                  {clock(s.seconds)} · {percent(s.share)}
                </span>
                <Icon n={on ? "up" : "down"} size={14} />
              </button>
              {bar(s.spans, "")}
              {on && (
                <dl style={{ "--share": s.share } as CSSProperties}>
                  <div>
                    <dt>{T("Speaking speed", "話す速さ")}</dt>
                    <dd>
                      {s.pace.unit === "words"
                        ? T(`${s.pace.value} words/min`, `毎分${s.pace.value}語`)
                        : T(`${s.pace.value} characters/min`, `毎分${s.pace.value}文字`)}
                    </dd>
                  </div>
                  <div>
                    <dt>{T("Share of speech", "発言の割合")}</dt>
                    <dd>{percent(s.share)}</dd>
                  </div>
                  <div>
                    <dt>{T("Turns", "発言回数")}</dt>
                    <dd>{s.turns}</dd>
                  </div>
                  <div>
                    <dt>{T("Longest turn", "最長の発言")}</dt>
                    <dd>
                      {clock(s.longest.seconds)}{" "}
                      <button
                        type="button"
                        className="time"
                        onClick={() => onSeek(s.longest.start)}
                        aria-label={T(
                          `Play from ${clock(s.longest.start)}`,
                          `${clock(s.longest.start)} から再生`,
                        )}
                      >
                        {clock(s.longest.start)}
                      </button>
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          );
        })}
      </section>
      <section>
        <h3>
          {T("AI insights", "AIによる気づき")}
          {m.insights && edits && (session.aiFeatures?.insights ?? session.summaries) && (
            <button type="button" className="link" disabled={busy} onClick={() => void generate()}>
              {busy ? <span className="spin" aria-hidden="true" /> : <Icon n="redo" size={14} />}
              {T("Regenerate", "再生成")}
            </button>
          )}
        </h3>
        {m.insights ? (
          INSIGHT_KINDS.map((k) => {
            const mine = m.insights!.filter((x) => x.kind === k),
              [icon, title] = KIND()[k];
            return (
              mine.length > 0 && (
                <div key={k} className={`noticed ${k}`}>
                  <h4>
                    <Icon n={icon} size={14} />
                    {title}
                  </h4>
                  <ul>
                    {mine.map((x, i) => {
                      const at = lineOf(m.segments, x.segment);
                      return (
                        <li key={i}>
                          {x.text}{" "}
                          {at && (
                            <button
                              type="button"
                              className="time"
                              onClick={() => onSeek(at.start)}
                              aria-label={T(`Play from ${clock(at.start)}`, `${clock(at.start)} から再生`)}
                            >
                              {clock(at.start)}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )
            );
          })
        ) : (
          <>
            <p className="hint">
              {!(session.aiFeatures?.insights ?? session.summaries)
                ? T(
                    "An admin can set up insights in AI settings.",
                    "管理者が AI 設定でインサイトを設定できます。",
                  )
                : T(
                    "Open questions, risks and suggestions that the minutes leave out.",
                    "議事録には載らない、未回答の質問、リスク、提案をまとめます。",
                  )}
            </p>
            {edits && (session.aiFeatures?.insights ?? session.summaries) && (
              <button type="button" className="button" disabled={busy} onClick={() => void generate()}>
                {busy ? <span className="spin" aria-hidden="true" /> : <Icon n="spark" />}
                {busy ? T("Generating…", "生成しています…") : T("Generate insights", "気づきを生成")}
              </button>
            )}
          </>
        )}
      </section>
    </div>
  );
}
