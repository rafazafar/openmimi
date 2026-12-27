import { languagePlan } from "./meetingLanguages";
import { getTranslation } from "./meetings/translations";
import { startTranslation, translateMinutes } from "./words";
import { postMinutes } from "./discord";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import type { Track } from "../shared/runner";
import { mergeTracks, toSegments } from "../shared/transcript";
import { readLink } from "../shared/links";
import type { Language } from "../shared/meetings";
import { reach } from "./access";
import { mailReady } from "./mail";
import { configured, enabled } from "./aiConfig";
import { audioKey, getSegments, getSpeakers, rawKey } from "./db";
import { copyLink } from "./links";
import { summarize, templateSections } from "./minutes";
import { settleHighlights } from "./notes";
import { backgroundFor, wordsFor } from "./projects";
import { transcribe, type Transcription } from "./providers";
import { applyRules, deliverWebhooks } from "./rules";
import { reason, RETRY } from "./steps";
import { readMinutes, writeMinutes } from "./savedMinutes";
import { finishRun, saveTranscript } from "./meetings/lifecycle";

export type ProcessParams = {
  minutes?: { language?: string | null; template?: string | null };
  meetingId: string;
  from: "audio" | "transcript";
  /** Missing on runs from before projects. */ by?: string;
  /** The site's own address, such as https://mimi.example.com. */ origin?: string;
};

/** Every write checks run_id, so a run that was replaced or whose meeting was deleted changes nothing. */
export class ProcessMeeting extends WorkflowEntrypoint<Env, ProcessParams> {
  override async run(event: Readonly<WorkflowEvent<ProcessParams>>, step: WorkflowStep) {
    const { meetingId: id, from, by = "", origin } = event.payload,
      run = event.instanceId,
      { DB, FILES } = this.env;
    const finish = async (name: string, status: "ready" | "failed", error: string | null) => {
      await step.do(name, async () => {
        await finishRun(DB, id, run, status, error);
      });
      if (from === "audio")
        await step
          .do("email the owner", RETRY, () => mailReady(this.env, id, run))
          .catch((e) => console.error("An email was not sent", id, e));
    };

    let detected: string | undefined;
    if (from === "audio") {
      try {
        // A link to a file is copied first, so that it can be played here and survives the original.
        await step.do("fetch link", { ...RETRY, timeout: "1 hour" }, async () => {
          const m = await DB.prepare(
            "SELECT source_url AS url FROM meetings WHERE id = ? AND run_id = ? AND size = 0",
          )
            .bind(id, run)
            .first<{ url: string | null }>();
          if (!m?.url || readLink(m.url)?.kind !== "file") return;
          const file = await copyLink(this.env, id, m.url);
          if (file)
            await DB.prepare(
              "UPDATE meetings SET content_type = ?, size = ?, filename = COALESCE(?, filename) WHERE id = ? AND run_id = ?",
            )
              .bind(file.type, file.size, file.name, id, run)
              .run();
        });
        await step.do("transcribe", { ...RETRY, timeout: "2 hours" }, async () => {
          // A retry after a crash must not pay for the same transcription twice.
          if (await FILES.head(rawKey(id, run))) return;
          const m = await DB.prepare(
            "SELECT filename, language, source_url AS url, size FROM meetings WHERE id = ? AND run_id = ?",
          )
            .bind(id, run)
            .first<{ filename: string; language: Language; url: string | null; size: number }>();
          const speech = await configured(this.env, "speech");
          const words = await wordsFor(DB, await reach(DB, { id: by }), id);
          if (m?.url && !m.size)
            return void (await FILES.put(
              rawKey(id, run),
              await transcribe(speech, m.url, m.filename, m.language, words),
            ));
          if (!m) return;
          const manifest = await DB.prepare(
            "SELECT tracks FROM jobs WHERE meeting=? AND service='finish' AND state='done'",
          )
            .bind(id)
            .first<string>("tracks");
          if (manifest) {
            const results = [];
            for (const track of JSON.parse(manifest) as Track[]) {
              const key: string = rawKey(id, run) + "-" + results.length;
              let raw = await FILES.get(key);
              if (!raw) {
                const file = await FILES.head(track.file);
                if (!file) throw new NonRetryableError("Missing speaker track.");
                const reply = await transcribe(
                  speech,
                  { size: file.size, open: async () => (await FILES.get(track.file))!, address: null },
                  "speaker.mp3",
                  m.language,
                  words,
                  !track.person,
                );
                await FILES.put(key, reply);
                raw = await FILES.get(key);
              }
              results.push({ ...(await raw!.json<Transcription>()), track });
            }
            await FILES.put(rawKey(id, run), JSON.stringify(mergeTracks(results)));
            return;
          }
          if (!(await FILES.head(audioKey(id))))
            throw new NonRetryableError("The recording is no longer in storage.");
          const address = origin?.startsWith("https:") ? `${origin}/p/recording/${id}/${run}` : null;
          await FILES.put(
            rawKey(id, run),
            await transcribe(
              speech,
              { size: m.size, open: async () => (await FILES.get(audioKey(id)))!, address },
              m.filename,
              m.language,
              words,
            ),
          );
        });
        detected =
          (await step.do("save transcript", RETRY, async () => {
            const raw = await FILES.get(rawKey(id, run));
            if (!raw) throw new NonRetryableError("The transcript is no longer in storage.");
            const t = (await raw.json()) as Transcription & { segments?: ReturnType<typeof toSegments> },
              segments = t.segments ?? toSegments(t.words);
            if (!segments.length) throw new NonRetryableError("No speech was found in this recording.");
            await saveTranscript(
              DB,
              id,
              run,
              segments,
              t.speaker_names ?? {},
              t.audio_duration_secs ?? segments.at(-1)!.end,
            );
            // A retry can resume after the transcript transaction committed.
            await settleHighlights(DB, id, true, run);
            return t.language_code ?? null;
          })) ?? undefined;
      } catch (e) {
        // Transcribing again must not hide a transcript that already worked.
        const kept = await step.do(
          "check for earlier transcript",
          async () =>
            !!(await DB.prepare(
              "SELECT 1 FROM meetings WHERE id=?1 AND (summary IS NOT NULL OR EXISTS (SELECT 1 FROM segments WHERE meeting_id=?1))",
            )
              .bind(id)
              .first()),
        );
        await finish("mark failed", kept ? "ready" : "failed", reason(e));
        return;
      }
    }

    // Sorting comes before the minutes, because a rule may choose how they are written. A rule that fails must not cost the transcript.
    if (from === "audio")
      await step
        .do("apply automations", RETRY, () => applyRules(this.env, id, run))
        .catch((e) => console.error("Automations failed", id, e));

    const plan =
      from === "audio"
        ? await step
            .do("language preferences", RETRY, () => languagePlan(DB, id, run, detected))
            .catch((e) => {
              console.error("Language preferences unavailable", id, e);
              return null;
            })
        : null;
    if (plan?.translate) {
      await step
        .do("translate transcript", RETRY, async () => {
          if (!(await enabled(this.env, "translate"))) return;
          const existing = await getTranslation(DB, id, plan.target);
          if (!existing || existing.status === "failed")
            await startTranslation(this.env, id, plan.target, plan.owner);
        })
        .catch((e) => console.error("Automatic translation failed", id, e));
    }

    if (!(await step.do("minutes configured", RETRY, () => enabled(this.env, "minutes")))) {
      await finish("finish without summary", "ready", null);
      if (from === "audio")
        await step
          .do("deliver webhooks", RETRY, () => deliverWebhooks(this.env, id, run, origin))
          .catch((e) => console.error("Webhooks failed", id, e));
      return;
    }
    try {
      await step.do("summarize", RETRY, async () => {
        const [segments, names, m] = await Promise.all([
          getSegments(DB, id),
          getSpeakers(DB, id),
          readMinutes(DB, id),
        ]);
        if (!segments.length || !m)
          throw new NonRetryableError("There is no transcript to generate minutes from.");
        const { template = m.template, language: requested = m.minutesLanguage } =
          event.payload.minutes ?? {};
        if (plan?.pair && m.summary) return;
        const language = requested ?? (plan?.pair ? plan.source : null);
        const summary = await summarize(
          await configured(this.env, "minutes"),
          { kind: "minutes", user: m?.owner ?? null },
          segments,
          names,
          {
            template: await templateSections(DB, template),
            language,
            background: await backgroundFor(DB, await reach(DB, { id: by }), id),
          },
        );
        const saved = await writeMinutes(DB, id, m, language ?? "", summary, {
          template,
          run,
        });
        if (!saved)
          throw new NonRetryableError("The meeting changed while the minutes were being generated.");
      });
    } catch (e) {
      // The transcript is still good, so the meeting is ready and only the summary is missing.
      await finish("finish with summary error", "ready", `Minutes could not be generated. ${reason(e)}`);
      return;
    }
    let warning: string | null = null;
    if (plan?.pair) {
      try {
        await step.do("second minutes language", RETRY, async () => {
          const m = await readMinutes(DB, id);
          if (!m?.summary || (m.minutesLanguage !== "en" && m.minutesLanguage !== "ja")) return;
          const language = m.minutesLanguage === "ja" ? "en" : "ja";
          if (m.versions[language]) return;
          const translated = await translateMinutes(this.env, m.owner, m.summary, language);
          const saved = await writeMinutes(DB, id, m, language, translated, {
            template: m.template,
            run,
            keepPrimary: true,
          });
          if (!saved) throw new NonRetryableError("The meeting changed during translation.");
        });
      } catch (e) {
        warning = `The second minutes language could not be generated. ${reason(e)}`;
      }
    }
    await finish("finish", "ready", warning);
    if (from === "audio")
      await step
        .do("deliver webhooks", RETRY, () => deliverWebhooks(this.env, id, run, origin))
        .catch((e) => console.error("Webhooks failed", id, e));
    if (from === "audio" && this.env.DISCORD_TOKEN)
      await step.do("post Discord minutes", RETRY, () => postMinutes(this.env, id));
  }
}
