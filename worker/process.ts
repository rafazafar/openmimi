import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { toSegments } from "../shared/transcript";
import type { Language } from "../shared/types";
import { audioKey, getSegments, getSpeakers, rawKey } from "./db";
import { summarize, transcribe, type Transcription } from "./providers";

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
            DB.prepare("UPDATE meetings SET status = 'summarizing', summary = NULL, duration = ?3 WHERE id = ?1 AND run_id = ?2").bind(id, run, t.audio_duration_secs ?? segments.at(-1)!.end),
          ]);
        });
      } catch (e) {
        // Transcribing again must not hide a transcript that already worked.
        const kept = await step.do("check for earlier transcript", async () => (await getSegments(DB, id)).length > 0);
        await finish("mark failed", kept ? "ready" : "failed", reason(e));
        return;
      }
    }

    const key = this.env.OPENAI_API_KEY;
    if (!key) return finish("finish without summary", "ready", null);
    try {
      await step.do("summarize", RETRY, async () => {
        const [segments, names] = await Promise.all([getSegments(DB, id), getSpeakers(DB, id)]);
        if (!segments.length) throw new NonRetryableError("There is no transcript to generate minutes from.");
        const summary = await summarize(this.env, key, segments, names);
        await DB.prepare("UPDATE meetings SET summary = ? WHERE id = ? AND run_id = ?").bind(JSON.stringify(summary), id, run).run();
      });
    } catch (e) {
      // The transcript is still good, so the meeting is ready and only the summary is missing.
      await finish("finish with summary error", "ready", `Minutes could not be generated. ${reason(e)}`);
      return;
    }
    await finish("finish", "ready", null);
  }
}
