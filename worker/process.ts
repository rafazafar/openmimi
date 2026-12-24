import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { toSegments } from "../shared/transcript";
import { readLink } from "../shared/links";
import type { Language } from "../shared/types";
import { reach } from "./access";
import { mailReady } from "./mail";
import { hasAi } from "./ai";
import { audioKey, getSegments, getSpeakers, rawKey } from "./db";
import { copyLink } from "./links";
import { summarize, templateSections } from "./minutes";
import { settleHighlights } from "./notes";
import { backgroundFor, wordsFor } from "./projects";
import { transcribe, type Transcription } from "./providers";
import { applyRules } from "./rules";
import { reason, RETRY } from "./steps";
import { readMinutes, writeMinutes } from "./savedMinutes";
import { dropTranslated } from "./words";

export type ProcessParams = { minutes?: { language?: string | null; template?: string | null }; meetingId: string; from: "audio" | "transcript"; /** Missing on runs from before projects. */ by?: string; /** The site's own address, such as https://mimi.example.com. */ origin?: string };

/** Every write checks run_id, so a run that was replaced or whose meeting was deleted changes nothing. */
export class ProcessMeeting extends WorkflowEntrypoint<Env, ProcessParams> {
  async run(event: Readonly<WorkflowEvent<ProcessParams>>, step: WorkflowStep) {
    const { meetingId: id, from, by = "", origin } = event.payload, run = event.instanceId, { DB, FILES } = this.env;
    const finish = async (name: string, status: "ready" | "failed", error: string | null) => {
      await step.do(name, async () => {
        await DB.prepare("UPDATE meetings SET status = ?, error = ? WHERE id = ? AND run_id = ?").bind(status, error, id, run).run();
      });
      if (from === "audio") await step.do("email the owner", RETRY, () => mailReady(this.env, id, run)).catch((e) => console.error("An email was not sent", id, e));
    };

    if (from === "audio") {
      try {
        // A link to a file is copied first, so that it can be played here and survives the original.
        await step.do("fetch link", { ...RETRY, timeout: "1 hour" }, async () => {
          const m = await DB.prepare("SELECT source_url AS url FROM meetings WHERE id = ? AND run_id = ? AND size = 0").bind(id, run).first<{ url: string | null }>();
          if (!m?.url || readLink(m.url)?.kind !== "file") return;
          const file = await copyLink(this.env, id, m.url);
          if (file) await DB.prepare("UPDATE meetings SET content_type = ?, size = ?, filename = COALESCE(?, filename) WHERE id = ? AND run_id = ?").bind(file.type, file.size, file.name, id, run).run();
        });
        await step.do("transcribe", { ...RETRY, timeout: "2 hours" }, async () => {
          // A retry after a crash must not pay for the same transcription twice.
          if (await FILES.head(rawKey(id, run))) return;
          const m = await DB.prepare("SELECT filename, language, source_url AS url, size FROM meetings WHERE id = ? AND run_id = ?").bind(id, run).first<{ filename: string; language: Language; url: string | null; size: number }>();
          const words = await wordsFor(DB, await reach(DB, { id: by }), id);
          if (m?.url && !m.size) return void (await FILES.put(rawKey(id, run), await transcribe(this.env, m.url, m.filename, m.language, words)));
          if (!m || !(await FILES.head(audioKey(id)))) throw new NonRetryableError("The recording is no longer in storage.");
          const address = origin?.startsWith("https:") ? `${origin}/p/recording/${id}/${run}` : null;
          await FILES.put(rawKey(id, run), await transcribe(this.env, { size: m.size, open: async () => (await FILES.get(audioKey(id)))!, address }, m.filename, m.language, words));
        });
        await step.do("save transcript", RETRY, async () => {
          const raw = await FILES.get(rawKey(id, run));
          if (!raw) throw new NonRetryableError("The transcript is no longer in storage.");
          const t = (await raw.json()) as Transcription, segments = toSegments(t.words);
          if (!segments.length) throw new NonRetryableError("No speech was found in this recording.");
          const mine = "EXISTS (SELECT 1 FROM meetings WHERE id = ?1 AND run_id = ?2)";
          await DB.batch([
            DB.prepare(`UPDATE recorder_items SET imported_transcript = 0, timed = 1 WHERE meeting_id = ?1 AND ${mine}`).bind(id, run),
            DB.prepare(`DELETE FROM segments WHERE meeting_id = ?1 AND ${mine}`).bind(id, run),
            DB.prepare(`DELETE FROM speakers WHERE meeting_id = ?1 AND ${mine}`).bind(id, run),
            DB.prepare(`INSERT INTO segments SELECT ?1, value->>'idx', value->>'speaker', value->>'start', value->>'end', value->>'text' FROM json_each(?3) WHERE ${mine}`).bind(id, run, JSON.stringify(segments)),
            DB.prepare(`INSERT INTO speakers SELECT ?1, key, value FROM json_each(?3) WHERE ${mine}`).bind(id, run, JSON.stringify(t.speaker_names ?? {})),
            dropTranslated(DB, id, null),
            DB.prepare("UPDATE meetings SET status = 'summarizing', summary = NULL, summary_versions = '{}', summary_rev = summary_rev + 1, summary_edited = 0, insights = NULL, duration = ?3 WHERE id = ?1 AND run_id = ?2").bind(id, run, t.audio_duration_secs ?? segments.at(-1)!.end),
          ]);
          await settleHighlights(DB, id, true);
        });
      } catch (e) {
        // Transcribing again must not hide a transcript that already worked.
        const kept = await step.do("check for earlier transcript", async () => !!await DB.prepare(
          "SELECT 1 FROM meetings WHERE id=?1 AND (summary IS NOT NULL OR EXISTS (SELECT 1 FROM segments WHERE meeting_id=?1))"
        ).bind(id).first());
        await finish("mark failed", kept ? "ready" : "failed", reason(e));
        return;
      }
    }

    // Sorting comes before the minutes, because a rule may choose how they are written. A rule that fails must not cost the transcript.
    if (from === "audio") await step.do("apply automations", RETRY, () => applyRules(this.env, id, run)).catch((e) => console.error("Automations failed", id, e));

    if (!hasAi(this.env)) return finish("finish without summary", "ready", null);
    try {
      await step.do("summarize", RETRY, async () => {
        const [segments, names, m] = await Promise.all([getSegments(DB, id), getSpeakers(DB, id), readMinutes(DB, id)]);
        if (!segments.length || !m) throw new NonRetryableError("There is no transcript to generate minutes from.");
        const { template = m.template, language = m.minutesLanguage } = event.payload.minutes ?? {};
        const summary = await summarize(this.env, { kind: "minutes", user: m?.owner ?? null }, segments, names, { template: await templateSections(DB, template), language, background: await backgroundFor(DB, await reach(DB, { id: by }), id) });
        const saved = await writeMinutes(DB, id, m, language ?? "", summary, { template, run });
        if (!saved) throw new NonRetryableError("The meeting changed while the minutes were being generated.");
      });
    } catch (e) {
      // The transcript is still good, so the meeting is ready and only the summary is missing.
      await finish("finish with summary error", "ready", `Minutes could not be generated. ${reason(e)}`);
      return;
    }
    await finish("finish", "ready", null);
  }
}
