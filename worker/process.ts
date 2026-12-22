import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { toSegments } from "../shared/transcript";
import type { Language } from "../shared/types";
import { audioKey, getSegments, getSpeakers, rawKey } from "./db";
import { summarize, templateSections } from "./minutes";
import { settleHighlights } from "./notes";
import { transcribe, type Transcription } from "./providers";

export type ProcessParams = { meetingId: string; from: "audio" | "transcript" };
const RETRY = { retries: { limit: 3, delay: "15 seconds", backoff: "exponential" } } as const;
// Workflows prefixes messages with the error class, which means nothing to the person reading them.
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^(\w*Error: )+/, "").slice(0, 600);

/** Every write checks run_id, so a run that was replaced or whose meeting was deleted changes nothing. */
export class ProcessMeeting extends WorkflowEntrypoint<Env, ProcessParams> {
  async run(event: Readonly<WorkflowEvent<ProcessParams>>, step: WorkflowStep) {
    const { meetingId: id, from } = event.payload, run = event.instanceId, { DB, FILES } = this.env;
    const finish = (name: string, status: "ready" | "failed", error: string | null) => step.do(name, async () => {
      await DB.prepare("UPDATE meetings SET status = ?, error = ? WHERE id = ? AND run_id = ?").bind(status, error, id, run).run();
    });

    if (from === "audio") {
      try {
        await step.do("transcribe", { ...RETRY, timeout: "2 hours" }, async () => {
          // A retry after a crash must not pay for the same transcription twice.
          if (await FILES.head(rawKey(id, run))) return;
          const m = await DB.prepare("SELECT filename, language FROM meetings WHERE id = ? AND run_id = ?").bind(id, run).first<{ filename: string; language: Language }>();
          const audio = m && (await FILES.get(audioKey(id)));
          if (!m || !audio) throw new NonRetryableError("The recording is no longer in storage.");
          await FILES.put(rawKey(id, run), await transcribe(this.env, audio, m.filename, m.language));
        });
        await step.do("save transcript", RETRY, async () => {
          const raw = await FILES.get(rawKey(id, run));
          if (!raw) throw new NonRetryableError("The transcript is no longer in storage.");
          const t = (await raw.json()) as Transcription, segments = toSegments(t.words);
          if (!segments.length) throw new NonRetryableError("No speech was found in this recording.");
          const mine = "EXISTS (SELECT 1 FROM meetings WHERE id = ?1 AND run_id = ?2)";
          await DB.batch([
            DB.prepare(`DELETE FROM segments WHERE meeting_id = ?1 AND ${mine}`).bind(id, run),
            DB.prepare(`DELETE FROM speakers WHERE meeting_id = ?1 AND ${mine}`).bind(id, run),
            DB.prepare(`INSERT INTO segments SELECT ?1, value->>'idx', value->>'speaker', value->>'start', value->>'end', value->>'text' FROM json_each(?3) WHERE ${mine}`).bind(id, run, JSON.stringify(segments)),
            DB.prepare(`INSERT INTO speakers SELECT ?1, key, value FROM json_each(?3) WHERE ${mine}`).bind(id, run, JSON.stringify(t.speaker_names ?? {})),
            DB.prepare("UPDATE meetings SET status = 'summarizing', summary = NULL, summary_edited = 0, insights = NULL, duration = ?3 WHERE id = ?1 AND run_id = ?2").bind(id, run, t.audio_duration_secs ?? segments.at(-1)!.end),
          ]);
          await settleHighlights(DB, id, true);
        });
      } catch (e) {
        // Transcribing again must not hide a transcript that already worked.
        const kept = await step.do("check for earlier transcript", async () => (await getSegments(DB, id)).length > 0);
        await finish("mark failed", kept ? "ready" : "failed", reason(e));
        return;
      }
    }

    if (!this.env.OPENAI_API_KEY) return finish("finish without summary", "ready", null);
    try {
      await step.do("summarize", RETRY, async () => {
        const [segments, names, m] = await Promise.all([getSegments(DB, id), getSpeakers(DB, id), DB.prepare("SELECT template, minutes_language AS language, owner_id AS owner FROM meetings WHERE id = ?").bind(id).first<{ template: string | null; language: string | null; owner: string | null }>()]);
        if (!segments.length) throw new NonRetryableError("There is no transcript to generate minutes from.");
        const summary = await summarize(this.env, { kind: "minutes", user: m?.owner ?? null }, segments, names, { template: await templateSections(DB, m?.template ?? null), language: m?.language ?? null });
        await DB.prepare("UPDATE meetings SET summary = ?, summary_rev = summary_rev + 1, summary_edited = 0 WHERE id = ? AND run_id = ?").bind(JSON.stringify(summary), id, run).run();
      });
    } catch (e) {
      // The transcript is still good, so the meeting is ready and only the summary is missing.
      await finish("finish with summary error", "ready", `Minutes could not be generated. ${reason(e)}`);
      return;
    }
    await finish("finish", "ready", null);
  }
}
