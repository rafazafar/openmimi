import { findQuote, lineAt, lineOf, type Highlight } from "../../shared/notes";
import { getSegments } from "../db";
/** Puts highlights back on their words after the text changed. Those whose words are gone go too. `anew`: the lines themselves are new, so only the time still counts. */
export async function settleHighlights(db: D1Database, id: string, anew = false, run?: string) {
  const { results } = await db
    .prepare("SELECT id, idx, at, start, quote FROM highlights WHERE meeting_id = ?")
    .bind(id)
    .all<Pick<Highlight, "id" | "idx" | "at" | "start" | "quote">>();
  if (!results.length) return;
  const segments = await getSegments(db, id),
    stay: unknown[] = [],
    go: string[] = [];
  for (const h of results) {
    const line = anew ? lineAt(segments, h.at) : lineOf(segments, h.idx);
    if (!anew && line?.text.startsWith(h.quote, h.start)) continue;
    // Transcribing anew may cut the lines elsewhere, so the neighbours count too.
    const near = line
        ? anew
          ? [line, ...segments.filter((s) => Math.abs(segments.indexOf(s) - segments.indexOf(line)) === 1)]
          : [line]
        : [],
      home = near.find((s) => s.text.includes(h.quote));
    if (home) stay.push([h.id, home.idx, findQuote(home.text, h.quote, h.start)]);
    else go.push(h.id);
  }
  const guard = `meeting_id = ?2 AND (?3 IS NULL OR EXISTS (
    SELECT 1 FROM meetings WHERE id = ?2 AND run_id = ?3 AND status = 'summarizing'
  ))`;
  await db.batch([
    db
      .prepare(
        `UPDATE highlights SET idx = v.value->>1, start = v.value->>2
      FROM json_each(?1) v WHERE highlights.id = v.value->>0 AND ${guard}`,
      )
      .bind(JSON.stringify(stay), id, run ?? null),
    db
      .prepare(`DELETE FROM highlights WHERE id IN (SELECT value FROM json_each(?1)) AND ${guard}`)
      .bind(JSON.stringify(go), id, run ?? null),
  ]);
}
