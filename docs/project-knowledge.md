# Project knowledge

Open a project and select **Knowledge**. The Records view remains the default.
Read the current situation, tasks and deadlines directly on the page. Use the gear icon to open **Knowledge settings**. Select **Update from records** to process existing transcripts. Automatic updates are on by default for new projects.

Admins can change **Automatic knowledge updates for new projects** in **Settings → Meeting defaults**. Existing projects keep their settings. To change one project, open **Knowledge settings** and use **Update automatically when records change**.

- Select a status count to filter actions and deadlines. Select it again to clear the filter. Select **Risks** to show only open risks in the main list. Select it again to restore the list.
- If an action has no agreed deadline, **Last mentioned** shows the latest known meeting date for that action. This date does not affect deadline warnings.
- **Due soon** includes today and the next three calendar days in your local time zone. A waiting or blocked task can also be overdue. An unsettled date does not trigger an overdue warning.
- A blue dot marks a change since your last visit in this browser. Expand the change to compare values. Select the clock for all recent changes.
- Select the source link beside a fact to open the transcript. The entry menu contains **Edit**, **Hide entry** and the available history.
- New facts, agreed revisions and explicit completion update the project automatically. A tentative date stays separate from the agreed date.
- If two firm statements disagree, expand the difference to compare both sources. Select the value to keep. A later agreement can also resolve the conflict.
- An edit keeps your wording in place. Select **Allow updates from meetings** in the entry menu to let meetings change it again.
- Select the check mark to complete an action or deadline. Use the row menu to defer it until tomorrow or for one week. The original deadline stays the same.
- Select the pause icon beside an entry to pause it for all project members. Select **Undo** to reverse the change.
- Restore hidden entries in the settings. Project actions are separate from checkboxes in meeting minutes.
- Project Ask AI receives current entries as context. It excludes paused and hidden entries, proposals and unresolved conflicts. The transcript remains the source for answers.

## Sort by urgency

Use the **Urgency** menu next to **Explore all**. The order applies to topics, entries in each section, status filters and Explorer. The first entry in each topic determines its position. People and glossary sections stay in alphabetical order.

- **Urgency** shows overdue work first, then work due today or in the next three days. Conflicts, blocked work and risks come next. A deadline more than 14 days past due moves below current work if there is no recent update. **Overdue** still lists it.
- **Most recent** uses the latest recorded update, recognized mention or manual edit. Processing a batch today does not give each entry today's date.
- **Deadline** puts the earliest agreed deadline first. Tentative and disputed dates do not count as agreed deadlines.

In **Urgency**, expand **Older entries** to see items without a firm date that have no recorded update for 14 days. The interval is 30 days for risks, waiting items and blocked work. This changes the display only. The counts and saved states stay the same. Explorer also shows older entries.

## Clean up an existing project

1. Select **Clean up** at the top of **Knowledge**. To limit the list, first open a topic, type or status. In Explorer, apply the filters and select **Clean up** beside the result count.
2. Review **Suggested**. It uses the same age limits as **Older entries**. It excludes firm deadlines, manual edits, confirmed entries and conflicts. Use **Tasks without a firm date** or **All eligible entries** to review other items. If there are no suggestions, check the selected filter before you continue.
3. Select individual entries or use **Select all**. This includes all matches, even those on later pages. Clear the checkboxes for items you want to keep.
4. Select **Pause … until mentioned**. The selected entries leave the current lists and Quick Find for everyone. This does not delete them or mark them done.
5. Use **Undo** to reverse the batch. Later, open **Paused and deferred** and select **Resume** beside an entry.

A paused entry returns when a knowledge update identifies the same item in a meeting dated after the pause. An older meeting processed later cannot resume it. Some uploads use the upload date as the record date. Check those dates before you select a batch. If automatic updates are off, the next manual update can identify a new mention.

Use **Hide entry** to keep an entry hidden until you restore it in settings.

## Topics and Explorer

Select **Topics** to see up to 12 subjects. Open a subject to read its actions, decisions, scope, proposals, risks and questions. The same entry can appear under more than one topic. An edit applies to the entry everywhere.

The browser uses recurring words in titles and terms from the project glossary. It checks titles and details for those words and aliases. A topic needs at least two matching entries. This step sends no data to an AI service. The index can change as the project changes. A subject can be missing if people use different words. Use **Project info** to add alternative spellings to a glossary term.

For projects with more than 20 current entries, select a topic or a type to see its entries. Smaller projects also show sections below the topics. Use **Show more** to see the next entries in a long section.

Select **Explore all** to search across topics, including entries that have no topic. Enter a keyword and select **View as topic** to group the results by type. Select **List results** to return to the compact list. Filter by type, status, owner or month. The month comes from the recording date when available. Otherwise it comes from the entry date. Select a result to open its details and transcript source. Use the entry menu to see any earlier versions.

## Upgrade an existing project

1. Refresh **Knowledge** after the update. The browser builds the index from existing entries. There is no database migration, import or change to entry IDs. Do not select **Rebuild** or **Update from records** for this upgrade.
2. Select **Done** to check completed actions and deadlines. For other resolved items, open **Resolved entries** on the Topics page or select **Resolved** in Explorer. Explorer initially shows current entries.
3. Open **Paused and deferred** on the Topics page to check paused tasks and deferred dates. Open **Knowledge settings → Hidden entries** to check hidden entries if you have edit access. Leave the entries there to keep their current state.
4. Select a previously edited entry. The saved wording, update lock, conflict choices, history and source links remain on the same entry. Select **View history** in its menu if it has earlier versions.

If you roll back this display change, deploy the previous web app. No data restore is necessary.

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
