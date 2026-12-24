/** One line of the minutes. `segment` is the idx of the transcript line that supports it, so the UI can jump there. */
export type Block = {
  kind: "text" | "bullet" | "todo";
  text: string;
  segment: number | null;
  done?: boolean;
};
export type Section = { heading: string; blocks: Block[] };
export type Summary = { title: string; sections: Section[] };

type Point = { text: string; segment: number };
/** How minutes were stored before they had free sections. */
type Fixed = {
  title: string;
  overview: string;
  topics: Point[];
  decisions: Point[];
  actions: (Point & { owner: string | null; due: string | null })[];
};

export function readSummary(stored: string | null): Summary | null {
  if (!stored) return null;
  const s = JSON.parse(stored) as Summary | Fixed;
  if ("sections" in s) return s;
  const ja = /[\u3040-\u30ff\u4e00-\u9fff]/.test(s.overview),
    [topics, decisions, actions] = ja
      ? ["議題", "決定事項", "アクションアイテム"]
      : ["Topics", "Decisions", "Action items"];
  const list = (heading: string, xs: Point[]): Section[] =>
    xs.length
      ? [{ heading, blocks: xs.map((x) => ({ kind: "bullet", text: x.text, segment: x.segment })) }]
      : [];
  return {
    title: s.title,
    sections: [
      { heading: "", blocks: [{ kind: "text", text: s.overview, segment: null }] },
      ...list(topics!, s.topics),
      ...list(decisions!, s.decisions),
      ...(s.actions.length
        ? [
            {
              heading: actions!,
              blocks: s.actions.map((a): Block => ({
                kind: "todo",
                segment: a.segment,
                text: `${a.owner ? `${a.owner}${ja ? "：" : ": "}` : ""}${a.text}${a.due ? (ja ? `（${a.due}）` : ` (${a.due})`) : ""}`,
              })),
            },
          ]
        : []),
    ],
  };
}

const KINDS = ["text", "bullet", "todo"];
/** Checks minutes a browser sent back. Returns null when they are not minutes. */
export function parseSummary(v: unknown): Summary | null {
  const s = v as Summary | null,
    str = (x: unknown, max: number) => typeof x === "string" && x.length <= max;
  if (!s || !str(s.title, 300) || !Array.isArray(s.sections) || s.sections.length > 200) return null;
  const sections = s.sections.map((x) =>
    x &&
    str(x.heading, 300) &&
    Array.isArray(x.blocks) &&
    x.blocks.length <= 500 &&
    x.blocks.every(
      (b) =>
        b &&
        KINDS.includes(b.kind) &&
        str(b.text, 5000) &&
        (b.segment === null || Number.isInteger(b.segment)),
    )
      ? {
          heading: x.heading,
          blocks: x.blocks.map((b) => ({
            kind: b.kind,
            text: b.text,
            segment: b.segment,
            ...(b.done === true ? { done: true } : {}),
          })),
        }
      : null,
  );
  return sections.every((x) => x !== null) ? { title: s.title, sections } : null;
}
export function summaryText(s: Summary): string {
  const line = (b: Block) =>
    b.kind === "text"
      ? `${b.text}\n`
      : b.kind === "bullet"
        ? `- ${b.text}`
        : `- [${b.done ? "x" : " "}] ${b.text}`;
  return s.sections
    .map((x) => `${x.heading ? `## ${x.heading}\n\n` : ""}${x.blocks.map(line).join("\n").trimEnd()}\n`)
    .join("\n");
}
