import type { Language } from "../../shared/meetings";
import { bad } from "../http";
import type { ProcessParams } from "../process";

import { isWorking, type Meeting, type Segment } from "../../shared/meetings";
import type { Written } from "../../shared/languages";
import type { Summary } from "../../shared/minutes";
import { batches } from "../ingest";

const transitions = {
  upload: { from: "audio", allowed: ["uploading"] },
  retry: { from: "audio", allowed: ["ready", "failed"] },
  summarize: { from: "transcript", allowed: ["ready"] },
} as const;

type RunOptions = {
  language?: Language | null;
  origin?: string;
  minutes?: ProcessParams["minutes"];
  finish?: { update: D1PreparedStatement; size: number };
  recorder?: { claim: string; guard: { sql: string; args: unknown[] }; commit: D1PreparedStatement };
};

/** Claims the meeting for a new run, then starts it. The claim fails if another run is working on it. */
/** `by` is the person it is for. It uses only what that person may see of the project. */
export async function startRun(
  env: Env,
  by: string,
  id: string,
  action: keyof typeof transitions,
  { language = null, origin, minutes, recorder, finish }: RunOptions = {},
) {
  const { from, allowed } = transitions[action];
  const run = crypto.randomUUID(),
    status = from === "audio" ? "transcribing" : "summarizing";
  const guard = recorder
    ? ` AND ${recorder.guard.sql} AND EXISTS (SELECT 1 FROM recorder_items
    WHERE meeting_id=meetings.id AND state='reserved' AND claim_id=? AND lease_until>?)`
    : finish
      ? " AND changes()=1"
      : "";
  const claim = env.DB.prepare(
    `UPDATE meetings SET status = ?, error = NULL, run_id = ?, language = COALESCE(?, language)
    ${finish ? ", size=?" : ""}${recorder ? ", upload_id=NULL" : ""} WHERE id = ? AND status IN (${allowed.map(() => "?").join(",")})${guard}`,
  ).bind(
    status,
    run,
    language,
    ...(finish ? [finish.size] : []),
    id,
    ...allowed,
    ...(recorder ? [...recorder.guard.args, recorder.claim, Date.now()] : []),
  );
  // Close the recorder claim in the same transaction that authorizes billing.
  const saved = finish
    ? (await env.DB.batch([finish.update, claim]))[1]!
    : recorder
      ? (await env.DB.batch([claim, recorder.commit]))[0]!
      : await claim.run();
  if (saved.meta.changes === 0) throw bad("This meeting is already being processed.", 409);
  try {
    await env.PROCESS.create({ id: run, params: { meetingId: id, from, by, origin, minutes } });
  } catch (e) {
    await env.DB.prepare(
      "UPDATE meetings SET status = iif(summary IS NOT NULL OR EXISTS (SELECT 1 FROM segments WHERE meeting_id = meetings.id), 'ready', 'failed'), error = 'Processing could not start. Try again.' WHERE id = ? AND run_id = ?",
    )
      .bind(id, run)
      .run();
    throw e;
  }
}
type Imported = {
  title: string;
  duration: number | null;
  createdAt: number;
  segments: Segment[];
  speakers: Record<string, string>;
  translation?: { language: Written; lines: string[] } | null;
  summary: Summary | null;
  summaryLanguage?: Written;
};
export function importStatements(db: D1Database, id: string, m: Imported, claim?: string) {
  const guard = claim
    ? " AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id = ?1 AND state = 'reserved' AND claim_id = ?2)"
    : " AND ?2 IS NULL";
  const open = `id = ?1 AND status = 'uploading' AND deleted_at IS NULL${guard}`;
  const when = `EXISTS (SELECT 1 FROM meetings WHERE ${open})`;
  const stmt = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(id, claim ?? null, ...args);
  const t = m.translation;
  return [
    ...batches(m.segments).map(({ json }) =>
      stmt(
        `INSERT INTO segments SELECT ?1, value->>'idx', value->>'speaker', value->>'start', value->>'end', value->>'text' FROM json_each(?3) WHERE ${when}`,
        json,
      ),
    ),
    stmt(
      `INSERT INTO speakers SELECT ?1, key, value FROM json_each(?3) WHERE ${when}`,
      JSON.stringify(m.speakers),
    ),
    ...(t
      ? [
          stmt(
            `INSERT INTO translations SELECT ?1, ?3, 'ready', NULL, 'import', ?4 WHERE ${when}`,
            t.language,
            Date.now(),
          ),
          ...batches(t.lines).map(({ offset, json }) =>
            stmt(
              `INSERT INTO translated SELECT ?1, ?3, key + ?4, value FROM json_each(?5) WHERE value <> '' AND ${when}`,
              t.language,
              offset,
              json,
            ),
          ),
        ]
      : []),
    stmt(
      `UPDATE meetings SET status = 'ready', upload_id = NULL, run_id = NULL, automated = 1, title = ?3, duration = ?4, created_at = ?5,
      summary = ?6, summary_rev = summary_rev + 1, minutes_language = iif(?2 IS NOT NULL AND ?6 IS NOT NULL, ?7, minutes_language) WHERE ${open}`,
      m.title,
      m.duration,
      m.createdAt,
      m.summary && JSON.stringify(m.summary),
      m.summaryLanguage ?? null,
    ),
  ];
}

export async function finishRun(
  db: D1Database,
  id: string,
  run: string,
  status: "ready" | "failed",
  error: string | null,
) {
  const result = await db
    .prepare(
      `UPDATE meetings SET status = ?, error = ?
    WHERE id = ? AND run_id = ? AND status IN ('transcribing','summarizing')`,
    )
    .bind(status, error, id, run)
    .run();
  return result.meta.changes === 1;
}

/** Recover a workflow that stopped before it reported a result. */
export async function recoverStoppedRun(env: Env, meeting: Meeting): Promise<Meeting> {
  if (!isWorking(meeting.status)) return meeting;
  const run = await env.DB.prepare("SELECT run_id FROM meetings WHERE id = ? AND status = ?")
    .bind(meeting.id, meeting.status)
    .first<string>("run_id");
  if (!run) return meeting;
  const state = await env.PROCESS.get(run)
    .then((instance) => instance.status())
    .catch(() => null);
  if (state?.status !== "errored" && state?.status !== "terminated") return meeting;
  const error = "Processing stopped unexpectedly. Try again.";
  const status = meeting.segments.length || meeting.summary ? "ready" : "failed";
  return (await finishRun(env.DB, meeting.id, run, status, error)) ? { ...meeting, status, error } : meeting;
}

/** Replace transcript data and advance the same run in one transaction. */
export async function saveTranscript(
  DB: D1Database,
  id: string,
  run: string,
  segments: Segment[],
  speakers: Record<string, string>,
  duration: number,
) {
  const mine = "EXISTS (SELECT 1 FROM meetings WHERE id = ?1 AND run_id = ?2 AND status = 'transcribing')";
  const results = await DB.batch([
    DB.prepare(
      `UPDATE recorder_items SET imported_transcript = 0, timed = 1 WHERE meeting_id = ?1 AND ${mine}`,
    ).bind(id, run),
    DB.prepare(`DELETE FROM segments WHERE meeting_id = ?1 AND ${mine}`).bind(id, run),
    DB.prepare(`DELETE FROM speakers WHERE meeting_id = ?1 AND ${mine}`).bind(id, run),
    DB.prepare(`DELETE FROM speaker_links WHERE meeting_id = ?1 AND ${mine}`).bind(id, run),
    DB.prepare(
      `INSERT INTO segments SELECT ?1, value->>'idx', value->>'speaker', value->>'start', value->>'end', value->>'text' FROM json_each(?3) WHERE ${mine}`,
    ).bind(id, run, JSON.stringify(segments)),
    DB.prepare(`INSERT INTO speakers SELECT ?1, key, value FROM json_each(?3) WHERE ${mine}`).bind(
      id,
      run,
      JSON.stringify(speakers),
    ),
    DB.prepare(`DELETE FROM translations WHERE meeting_id = ?1 AND ${mine}`).bind(id, run),
    DB.prepare(
      "UPDATE meetings SET status = 'summarizing', summary = NULL, summary_versions = '{}', summary_rev = summary_rev + 1, summary_edited = 0, insights = NULL, duration = ?3 WHERE id = ?1 AND run_id = ?2 AND status = 'transcribing'",
    ).bind(id, run, duration),
  ]);
  return results.at(-1)!.meta.changes === 1;
}

export async function commitImport(db: D1Database, id: string, record: Imported) {
  await db.batch(importStatements(db, id, record));
}
