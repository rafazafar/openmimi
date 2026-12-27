# Project knowledge

Open a project and select **Knowledge**. The Records view remains the default.
Read the current situation, tasks and deadlines directly on the page. Use the gear icon to open **Knowledge settings**. Select **Update from records** to process existing transcripts. Automatic updates are off by default.

- Select a status count to filter actions and deadlines. Select it again to clear the filter. Select **Risks** to show only open risks in the main list. Select it again to restore the list.
- **Due soon** includes today and the next three calendar days in your local time zone. A waiting or blocked task can also be overdue. An unsettled date does not trigger an overdue warning.
- A blue dot marks a change since your last visit in this browser. Expand the change to compare values. Select the clock for all recent changes.
- Select the source link beside a fact to open the transcript. The entry menu contains **Edit**, **Hide entry** and the available history.
- New facts, agreed revisions and explicit completion update the project automatically. A tentative date stays separate from the agreed date.
- If two firm statements disagree, expand the difference to compare both sources. Select the value to keep. A later agreement can also resolve the conflict.
- An edit keeps your wording in place. Select **Allow updates from meetings** in the entry menu to let meetings change it again.
- Select the check mark to complete an action or deadline. Use the row menu to defer it until tomorrow or for one week. The original deadline stays the same.
- Select **Pause until mentioned** to hide an item until a newer meeting mentions the same task. The item returns when the knowledge update identifies the mention. Use **Paused and deferred** to resume an item manually. These changes apply to all project members.
- Restore hidden entries in the settings. Project actions are separate from checkboxes in meeting minutes.
- Project Ask AI receives current entries as context. It excludes proposals and unresolved conflicts. The transcript remains the source for answers.

## People and terminology

Open **Project info** to add a person, role, term, definition, alternative spelling or pronunciation. Knowledge and Project info use the same entries. A contact has no effect on project access. Hide an entry in either tab to remove it from both. Use Knowledge settings to restore it.

Meeting updates add people with explicit roles and terms with definitions. Current names, roles, terms and definitions help the AI interpret transcripts for minutes and answers. Proposals, hidden entries and unresolved conflicts are excluded from this reference information.

**Additional spellings** keeps the earlier list of names and terms. You can still paste a list there. When you choose a project before recording or uploading, supported speech providers receive up to 200 valid project spellings. The system includes saved spellings first, then names and terms, then aliases and pronunciation hints. Each spelling can have up to 50 characters and five words. A longer name still appears in the project.

## Processing and access

Apply D1 migrations through `0027_ai_settings.sql` before you run this version. The scheduled worker checks up to ten projects every five minutes. Each job processes up to eight records per invocation. A manual request starts processing immediately. A scheduled check resumes interrupted work. After a provider error, correct the problem and select **Retry update**. Stopping a job also disables automatic updates. A request already sent can still incur a charge.

Only meetings available to the whole project contribute. Direct project membership grants access to all descendants. In workspace-visible projects the entire path to a record must also be workspace-visible. A grant to one record does not give access to the Knowledge tab. Public links do not include it.

The worker processes records in creation order and uses the creation date in UTC. This date can differ from the actual date of an imported meeting. Check relative dates. Each batch refers to its predecessor. If a transcript changes, a meeting moves or access changes, only the valid sequence before that point remains visible. Update to process the affected records again. A rebuild processes all records in a separate set of batches before replacing the current version.

Editor changes are stored separately and replayed with the project. Corrections that depend on unavailable sources are hidden. Reviews apply only to matching values. Automatic matching uses a model reference or a normalized title and type. Different wording can still produce duplicates. A rebuild can change the generated history. Moving a project into another project deletes its project knowledge.

The worker records recent run times, model, prompt version, token counts and number of changes. The results contain transcript excerpts. Keep database backups private. The UI shows recent runs under **Knowledge settings**.

## Provider

In **Settings → AI models**, edit **Project knowledge** to select the connection, model ID and reasoning effort. This setting applies to manual and automatic updates. If the function has no override, it uses the workspace default. If neither is set, the server settings below apply.

Set `KNOWLEDGE_BASE_URL` and `KNOWLEDGE_API_KEY` together for a separate Chat Completions provider. The default model is `cx/gpt-6.2-sol` with `medium` reasoning effort. For other routes, set `KNOWLEDGE_MODEL` to the model ID that your provider accepts. See [Settings](../README.md#settings).

Without these credentials, Knowledge uses the existing structured output provider. OpenAI Responses uses medium effort for Sol. Workers AI keeps its own model settings.

The base URL must include the API version if required. The worker appends `/chat/completions`. The provider must support JSON responses. Set `KNOWLEDGE_EFFORT` only if the model accepts it.

An update sends the transcript, speaker names, project brief, vocabulary and a selection of existing entries to the provider. The worker validates the response format and checks that each cited line exists. A valid reference does not prove that the claim is correct.

See the [evaluation plan](../evals/README.md) before changing the prompt or model.
