# Project knowledge evaluation plan

Use Node 24. The current prompt version is `project-4`. The runner calls the same `processSource` code as the Worker. The chat adapter also matches the separate knowledge provider. Only synthetic transcripts are included. Reports stay under the ignored `evals/reports/` directory by default.

## Check the harness

```sh
npm run test:eval
npm run eval -- --suite all --repeat 2
```

Offline runs supply scripted answers from the labels. These runs check scoring and state transitions. They cannot measure model quality. Worker tests cover the database, user edits, access changes and provider failures. The browser test uses fixtures.

## Run a model

Supply `KNOWLEDGE_BASE_URL` and `KNOWLEDGE_API_KEY` together or use the configured OmniRouter items in macOS Keychain. Only `--live` contacts a provider. The runner sends the transcript and the model's previous state. It keeps reference answers out of the prompt.

```sh
npm run eval -- --live --model "$MODEL" --suite software --limit 1
npm run eval -- --live --model "$MODEL" --suite extraction
npm run eval -- --live --model "$MODEL" --suite reconciliation --repeat 3
npm run eval -- --live --model "$MODEL" --suite longitudinal
npm run eval -- --compare baseline.json candidate.json
```

Repeat `--model` to run several models with the same settings. Use separate runs for different `--effort` values. The limit applies to each project and each repetition. Use `--out` to select a new report directory. Estimates use optional `--prices rates.json`. Each model ID maps to input and output rates in USD per million tokens. For example, `{"model-id":{"input":1,"output":2}}` specifies sample rates. The estimate excludes discounts and cache prices.

For prompt experiments, supply `--prompt variant.json` with string fields `version` and `instructions`. Keep the output contract unchanged. Increment the production prompt version when you adopt a change. Freeze the dataset, prompt and settings for each comparison.

## Test sequence

| Suite | Cases | Purpose |
| --- | ---: | --- |
| extraction | 25 | Start each independent example with an empty project. |
| reconciliation | 34 | Replay software, Japanese and bilingual discussions in order. |
| longitudinal | 50 | Interleave ten deliverables. Check state after 1, 5, 10, 20 and 50 meetings. |
| conflicts | 10 | Check three direct contradictions and their resolutions. |
| updates | 6 | Check aliases, pronunciation, waiting, blocked work and recovery. |
| dev | 110 | Tune with development projects, including the construction project. |
| holdout | 20 | Reserve operations and troubled projects for final validation. |
| all | 130 | Run every project in sequence with separate state for each project. |

Suites overlap. You can also select a single project by its key in `projects.mjs`. The holdout is separate from the default tuning set. Its labels are visible in the repository. Add independent reviewed examples before using results for release decisions.

1. Verify one small case for each model. Check transport, JSON, latency and token counts.
2. Run extraction and reconciliation. Review mistakes separately for English, Japanese and mixed speech.
3. Keep the model's own state for the long replay. Check for duplicate items, changed owners, unresolved proposals and unsupported completions.
4. Repeat candidate runs to measure variation. Compare reports with matching case IDs. Inspect each changed case. Do not tune on the holdout.
5. Use the frozen candidates on the holdout. Review the cited speech and every unsupported commitment. Include a human check of the overview and its omissions.
6. Before wider use, test with approved, anonymized conversations. Ask a reviewer to identify the next deadline, owner, unresolved question and latest decision within 30 seconds. Record accuracy and time.

## Interpret the results

The scorer matches a subject expression and type, then checks the owner, date, status, dependencies, aliases, pronunciation and selected terms. Precision uses all returned changes. Recall uses all expected changes. Evidence recall checks the expected line. State accuracy includes tentative alternatives and unresolved conflicts. It penalizes extra records. Review alerts count new conflicting values. Compare correct alerts with the expected conflicts and the number of false alerts. Check the median and 95th percentile of elapsed time per turn. The total time (`totalMs`) sums all requests, including failures. The elapsed time (`elapsedMs`) measures the full run for one configuration. Concurrent runs can finish sooner. The inconsistency count compares exact changes across runs. Review the original text for paraphrases, support and meaning. The scorer excludes free-text overviews. Short synthetic turns do not establish long-transcript performance.

A failed request stops the affected project. HTTP 401, 403 and 429 stop the remaining cases for that model. Failed calls count separately. The runner exits with an error for incomplete runs and offline mismatches. Live scores require review. Never rank an incomplete run.

Initial review targets are 95% action precision, 90% action recall, 97% deadline accuracy, 97% decision precision and 98% citation support. Check for zero invented confirmed commitments and zero access leaks. Inspect any drop above five percentage points in the long replay. These are proposed targets. Automated evidence matching alone cannot establish citation support.

## Evaluate the other functions

Use a disposable local OpenMimi instance with its own Wrangler persistence directory and no automations or private records. Apply the database migrations there. Select the candidate in **Settings → AI models**. The runner uses the effective function route, including server defaults. It refuses remote app URLs. It sends real provider requests and removes the synthetic meetings and chats after each case. Provider charges can apply.

Set `OPENMIMI_EVAL_PASSWORD` in your shell for the test instance. Use Node 24.

```sh
npm run eval:functions -- --instance http://127.0.0.1:8792 \
  --feature minutes --feature ask --feature insights --feature translation --repeat 3
```

Use `--case release-en` for a smoke run. Supply a separate cases JSON file with `--fixtures` for a holdout set. Use the fields in `function-cases.mjs` and keep them fixed across candidates. Use `--out` to keep each candidate in a separate directory. To compare, pass the paths to two reports for the same feature and fixtures.

```sh
npm run eval:functions -- --compare baseline/minutes.json --compare candidate/minutes.json
```

### Speech

Use reference WAV clips and a JSON manifest. On macOS with Samantha, Daniel and Kyoko installed, generate three synthetic smoke clips with `node evals/make-speech-fixtures.mjs`. FFmpeg is required. Keep the same WAV files for every candidate.

```sh
npm run eval:functions -- --instance http://127.0.0.1:8792 \
  --feature transcription --feature live --audio evals/reports/speech-fixtures/manifest.json
```

Run either speech feature on its own to compare a single candidate. The live suite needs an ElevenLabs connection for real-time transcription. A manifest is an array of objects with `id`, a relative `wav` path, `language` (`en`, `ja`, `ja+en`, or `auto`), a verbatim `reference`, and `unit` (`word` for English or `character` for Japanese and mixed speech). You can add a per-clip `maxError` fraction. For speaker checks in recorded transcription, add `turns` with `start` and `end` in seconds and a reference `speaker`. Use non-overlapping turns. Midpoint coverage and pairwise speaker errors check separation without depending on the provider's speaker names. This measure does not assess overlap or replace diarization error rate.

The live runner sends 16 kHz PCM in 100 ms chunks at playback speed. It records time to first partial text, time to the last committed text, and the delay after the last audio chunk. Recorded transcription completion time includes the recording workflow, including minutes if enabled. Use the same minutes settings for each speech candidate.

### Review the results

The initial text suite has four synthetic meetings with English, Japanese and mixed speech. It checks facts and citations against separate reference fields. Reports include raw outputs and explain which checks failed. These checks can miss false claims and reject valid paraphrases. Before selecting a default, have a reviewer score each output against its source without showing which model produced it.

| Function | What the reviewer checks |
| --- | --- |
| Minutes | Required decisions, actions, owners and dates. Proposed or cancelled work stays separate from commitments. |
| Ask AI | Correct answers and citations, clear abstention when the record has no answer, and no unsupported claims. |
| Insights | Each insight follows from its source, adds value beyond the minutes, and gives uncertainty as appropriate. |
| Translation | Meaning, negation, names, numbers and deadlines remain intact in each line. |
| Recorded transcription | Word or character error rate, speaker separation, and timing on real reference clips. |
| Live transcription | Committed text accuracy, missing words, first partial latency and the delay after speech stops. |

Freeze the cases, audio, route and run count before comparing models. Add independent holdout cases before selecting defaults. For speech, include consented real recordings with varied microphones, accents, background noise and overlapping speech. For text, include long meetings, project-wide questions and a human check for unsupported claims. Keep reports private when evaluating real material.
