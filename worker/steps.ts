import type { Language } from "../shared/types";
import { bad } from "./http";
import type { ProcessParams } from "./process";

export const RETRY = { retries: { limit: 3, delay: "15 seconds", backoff: "exponential" } } as const;
/** Workflows prefixes messages with the error class, which means nothing to the person reading them. */
export const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^(\w*Error: )+/, "").slice(0, 600);

type RunOptions = {
  language?: Language | null; origin?: string; minutes?: ProcessParams["minutes"];
  recorder?: { claim: string; guard: { sql: string; args: unknown[] }; commit: D1PreparedStatement };
};

/** Claims the meeting for a new run, then starts it. The claim fails if another run is working on it. */
/** `by` is the person it is for. It uses only what that person may see of the project. */
export async function startRun(env: Env, by: string, id: string, from: ProcessParams["from"], allowed: string, { language = null, origin, minutes, recorder }: RunOptions = {}) {
  const run = crypto.randomUUID(), status = from === "audio" ? "transcribing" : "summarizing";
  const guard = recorder ? ` AND ${recorder.guard.sql} AND EXISTS (SELECT 1 FROM recorder_items
    WHERE meeting_id=meetings.id AND state='reserved' AND claim_id=? AND lease_until>?)` : "";
  const claim = env.DB.prepare(`UPDATE meetings SET status = ?, error = NULL, run_id = ?, language = COALESCE(?, language)
    ${recorder ? ", upload_id=NULL" : ""} WHERE id = ? AND status IN (${allowed})${guard}`)
    .bind(status, run, language, id, ...(recorder ? [...recorder.guard.args, recorder.claim, Date.now()] : []));
  // Close the recorder claim in the same transaction that authorizes billing.
  const saved = recorder ? (await env.DB.batch([claim, recorder.commit]))[0]! : await claim.run();
  if (saved.meta.changes === 0) throw bad("This meeting is already being processed.", 409);
  try { await env.PROCESS.create({ id: run, params: { meetingId: id, from, by, origin, minutes } }); }
  catch (e) {
    await env.DB.prepare("UPDATE meetings SET status = iif(summary IS NOT NULL OR EXISTS (SELECT 1 FROM segments WHERE meeting_id = meetings.id), 'ready', 'failed'), error = 'Processing could not start. Try again.' WHERE id = ? AND run_id = ?").bind(id, run).run();
    throw e;
  }
}
