import { readSummary, type Summary } from "../shared/minutes";
import { saveVersion, selectVersion, type Versions } from "../shared/summaryVersions";

export async function readMinutes(db: D1Database, id: string) {
  const row = await db
    .prepare(
      `SELECT summary, summary_versions AS versions, summary_edited AS edited, summary_rev AS rev,
    minutes_language AS minutesLanguage, template, owner_id AS owner FROM meetings WHERE id = ?`,
    )
    .bind(id)
    .first<{
      summary: string | null;
      versions: string;
      edited: number;
      rev: number;
      minutesLanguage: string | null;
      template: string | null;
      owner: string | null;
    }>();
  return (
    row && {
      ...row,
      summary: readSummary(row.summary),
      versions: JSON.parse(row.versions) as Versions,
      edited: Boolean(row.edited),
    }
  );
}

/** Commit the new text and its language together. A failed generation leaves all saved versions intact. */
export function writeMinutes(
  db: D1Database,
  id: string,
  current: NonNullable<Awaited<ReturnType<typeof readMinutes>>>,
  key: string,
  summary: Summary,
  generated?: { template: string | null; run: string; keepPrimary?: boolean },
) {
  const saved = saveVersion(current, key, summary, generated);
  const next = generated?.keepPrimary ? selectVersion(saved, current.minutesLanguage ?? "") : saved;
  return db
    .prepare(
      `UPDATE meetings SET summary = ?, summary_versions = ?, summary_edited = ?, minutes_language = ?, template = ?, summary_rev = summary_rev + 1
    WHERE id = ? AND summary_rev = ? AND ${generated ? "status = 'summarizing' AND run_id = ?" : "status = 'ready'"} RETURNING summary_rev AS rev`,
    )
    .bind(
      JSON.stringify(next.summary),
      JSON.stringify(next.versions),
      Number(next.edited),
      next.minutesLanguage,
      next.template,
      id,
      current.rev,
      ...(generated ? [generated.run] : []),
    )
    .first<{ rev: number }>();
}
