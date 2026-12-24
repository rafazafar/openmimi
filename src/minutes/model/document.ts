import type { Block, Summary } from "../../../shared/minutes";
export type Kind = "heading" | Block["kind"];
export type Row = { key: number; kind: Kind; text: string; segment: number | null; done: boolean };
let nextKey = 0;
export const row = (kind: Kind, text = "", segment: number | null = null, done = false): Row => ({
  key: nextKey++,
  kind,
  text,
  segment,
  done,
});
export const toRows = (s: Summary): Row[] =>
  s.sections.flatMap((x) => [
    ...(x.heading ? [row("heading", x.heading)] : []),
    ...x.blocks.map((b) => row(b.kind, b.text, b.segment, b.done)),
  ]);
export function toSummary(title: string, rows: Row[]): Summary {
  const sections: Summary["sections"] = [];
  for (const r of rows) {
    if (r.kind === "heading") {
      if (r.text.trim()) sections.push({ heading: r.text.trim(), blocks: [] });
      continue;
    }
    if (!r.text.trim()) continue;
    if (!sections.length) sections.push({ heading: "", blocks: [] });
    sections
      .at(-1)!
      .blocks.push({
        kind: r.kind,
        text: r.text.trim(),
        segment: r.segment,
        ...(r.done && r.kind === "todo" ? { done: true } : {}),
      });
  }
  return { title: title.trim(), sections };
}

export function splitLine(rows: Row[], current: Row, start: number, end: number) {
  const next = row(current.kind === "heading" ? "text" : current.kind, current.text.slice(end));
  const result = rows.flatMap((line) =>
    line.key === current.key ? [{ ...line, text: current.text.slice(0, start) }, next] : [line],
  );
  return { rows: result, next };
}

export function joinLine(rows: Row[], index: number) {
  const before = rows[index - 1],
    current = rows[index];
  if (!before || !current) return;
  const result = rows
    .filter((line) => line.key !== current.key)
    .map((line) => (line.key === before.key ? { ...line, text: before.text + current.text } : line));
  return { rows: result, focus: { key: before.key, offset: before.text.length } };
}
