import type { Language } from "../shared/types";
import { bad } from "./http";
import type { ProcessParams } from "./process";

export const RETRY = { retries: { limit: 3, delay: "15 seconds", backoff: "exponential" } } as const;
/** Workflows prefixes messages with the error class, which means nothing to the person reading them. */
export const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^(\w*Error: )+/, "").slice(0, 600);

/** Claims the meeting for a new run, then starts it. The claim fails if another run is working on it. */
/** `by` is the person it is for. It uses only what that person may see of the project. */
export async function startRun(env: Env, by: string, id: string, from: ProcessParams["from"], allowed: string, { language = null, origin, minutes, recorderClaim }: { recorderClaim?: string; language?: Language | null; origin?: string; minutes?: ProcessParams["minutes"] } = {}) {
  const run = crypto.randomUUID(), status = from === "audio" ? "transcribing" : "summarizing";
  const guard = recorderClaim ? " AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM recorder_items WHERE meeting_id=meetings.id AND claim_id=? AND lease_until>?)" : "";
  const claim = await env.DB.prepare(`UPDATE meetings SET status = ?, error = NULL, run_id = ?, language = COALESCE(?, language) WHERE id = ? AND status IN (${allowed})${guard}`)
    .bind(status, run, language, id, ...(recorderClaim ? [recorderClaim, Date.now()] : [])).run();
  if (claim.meta.changes === 0) throw bad("This meeting is already being processed.", 409);
  try { await env.PROCESS.create({ id: run, params: { meetingId: id, from, by, origin, minutes } }); }
  catch (e) {
    await env.DB.prepare("UPDATE meetings SET status = iif(summary IS NOT NULL OR EXISTS (SELECT 1 FROM segments WHERE meeting_id = meetings.id), 'ready', 'failed'), error = 'Processing could not start. Try again.' WHERE id = ? AND run_id = ?").bind(id, run).run();
    throw e;
  }
}
