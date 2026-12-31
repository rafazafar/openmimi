# Voice recorder adapters

Use **Recorders** to connect your own accounts or devices, sync notes and import selected files. Start with one recording whose participants consent to the import and its destination. Review workspace visibility and transcription costs before enabling unattended deliveries.

## USB recorder or SD card

1. Connect the recorder with a USB data cable or insert its memory card. Select file transfer mode if necessary.
2. Open **Recorders → USB recorder or SD card**. Choose the recording folder or select individual files.
3. Review the files. The browser reads subfolders and calculates a content ID locally. The date is the file modification date. Correct it during review if necessary.
4. Choose **Select new** or select individual recordings. Check possible multitrack groups separately. Choose one track from each group. Separate files, including consecutive parts, create separate meetings.
5. Check the language and destination. Select **Import recordings**. This saves one storage connection for your account and sends the selected files in sequence. A new destination applies to future imports.
6. If the drive disconnects, reconnect it. Select the remaining files again on the results page. Retry before you close the page.

The storage importer accepts PCM WAV and MP3 files up to 4 GiB each. It checks file headers. A damaged file can still fail during transcription. Export floating-point WAV, DSS and WMA recordings as PCM WAV or MP3 first. The drive must be accessible from the operating system. No local service is necessary.

In browsers with directory handles, you can remember one folder in this browser. Select **Check for new recordings** to read the folder again. **Forget folder** removes the local reference. The browser can request permission again. No background scan runs.

The list uses local import history. On another browser, a file can appear new. The server checks the content ID again for the same connection. Renaming a file does not change this ID. The **Import audio file** shortcut uses separate history. Removing and recreating a connection can cause duplicate imports.

## Plaud Cloud

Enable Cloud Sync in the Plaud app. In **Recorders → Plaud**, select **Sign in with Plaud**. The first sync uses the initial date range that you select.

To import specific recordings from a connected account, select **Browse recordings**.

1. Use **All**, **New** or **Imported** to filter the recordings. Select **Load more recordings** to see older files. The counts and **Select all** apply to the files in the list.
2. Select the recordings to import. Choose a project for each recording or use **Assign project** for the selection. **Unassigned** saves the meeting outside a project.
3. Select **Import**. Keep the page open until OpenMimi sends all the files for import. **Stop after this file** lets the current import finish.

Manual imports keep your default project, automatic sync schedule and sync progress. If auto-sync is on, it can also import files that you did not select. **Sync now** starts the usual sync. OpenMimi checks each file again before import. If the meeting already exists, select its title to open it. Its project stays the same.

**Restore** recovers a meeting from the OpenMimi trash. After permanent deletion, you can select the cloud file again to create a new meeting. Transcription can incur a new charge.

The list shows files in Plaud Cloud. To delete a source file or check the recorder battery and storage, use the Plaud app.

## Doway Bluetooth

OpenMimi can import saved MP3 files from X Note. We tested firmware `228344` with Chrome on macOS. Other recorders that use the Doway app can work if they use the same Bluetooth protocol.

1. Wake the recorder. Disconnect it from the Doway app. Keep it near the computer.
2. Open **Recorders → Doway → Import over Bluetooth**. Doway is between Plaud and Comu.
3. Select the recorder in the browser. If the device is missing, cancel the picker and select **Try all Bluetooth devices**. The browser will also show unrelated devices.
4. Select individual recordings or **Select all**. **Deselect all** clears the selection. The list excludes imported files, empty files and files over 256 MiB from the selection.
5. Choose a project that you can edit or leave the recording **Unassigned**. To use one project for multiple recordings, select them and use **Assign project**. You can change individual rows after this step.
6. Select **Import recording** or the button with the number of selected recordings. Keep the page open. OpenMimi checks each MP3 before upload. The usual transcription settings and charges apply.

After OpenMimi reads the recording list, you can visit other pages in the same tab. Return to **Recorders → Doway** and select **Reconnect last recorder**. OpenMimi waits for you to select the button before it connects.

After a reload or a browser restart, the shortcut is available only if the browser can return the same approved device. Otherwise, select **Import over Bluetooth** and choose the recorder again. OpenMimi saves a local hash for your account only in browsers that support this lookup. It never selects a recorder by name alone.

Use **Choose another recorder** to change the selection. **Forget** clears the shortcut in OpenMimi. Your recordings and the browser's Bluetooth permissions stay unchanged.

Use **All**, **New** and **Imported** to filter the list. Select an imported row to open the meeting. **Refresh** checks the recorder and the current projects again. Stop an active recording on the device before you import a saved file.

**New** shows recordings that have no saved copy in OpenMimi. If a meeting is **In Trash**, select **Restore** to return it to the library. This uses the existing audio and transcript. If you permanently delete a meeting, its recording appears under **New** again. Importing it creates a new meeting. Transcription charges can apply again.

OpenMimi compares the original MP3 filename and byte count with your Doway import history in the browser. The filename contains the time on the recorder clock. The comparison works after you rename the meeting or move it to another project. Two devices can produce the same filename and size. During import, OpenMimi uses the content ID to prevent duplicates on the same connection. The browser does not send the list of other recordings or the Bluetooth identifier to the server.

For a normal import, OpenMimi releases Bluetooth after it reads the list and after each download. The recorder can show **Disconnected** while you choose files or while OpenMimi saves them. The browser reconnects for the next download and can retry an interrupted transfer up to three times.

If the browser cannot reconnect, wake the recorder. Select **Reconnect & import** and choose the same recorder again. OpenMimi keeps your selections and projects.

OpenMimi imports one recording at a time. **Cancel** stops the download. **Stop after this file** lets the current upload finish. Completed imports stay in the library. If a save fails, select **Retry import** on the same page. OpenMimi uses the copy in memory or completes the save from a verified file that has already reached storage.

### Free up space on X Note

The indicator next to the battery shows the percentage of free storage. If the recorder does not report its capacity, the list shows the total size of the recordings. The storage counter can stay at the same value after you delete a small file.

- **After an earlier import**, open **Imported**. Select the recordings to remove. Select **Free up space**, check the size, then select **Delete from X Note**. OpenMimi reads the selected audio over Bluetooth again. This check does not start transcription.
- **During a new import**, turn on **Delete after import**. Select **Import & delete**. The switch applies only to this batch. It is off by default. Keep the page open and the recorder nearby until the check finishes.

Both actions permanently delete only the selected files on X Note. The meetings and audio stay in OpenMimi. You cannot select files marked **In Trash** for cleanup. To keep a copy on the recorder, leave **Delete after import** off.

OpenMimi checks that you own the saved meeting. It compares the complete MP3 on the recorder with the saved audio. If the check fails, OpenMimi stops before it sends a delete request. If the link fails during deletion, use **Refresh** to check which files remain. OpenMimi never repeats a delete request automatically.

Cleanup is available on X Note firmware `228344` when the recorder is idle. Other compatible Doway devices can still import recordings.

### Copy live audio on X Note

Start recording on the device. Select **Import over Bluetooth** or **Refresh**, then **Capture live audio**. Select **End copy and review**. Check the duration and project. Select **Import recording** or **Discard copy**. Both actions leave the recorder running. Use the device to stop it. A live copy contains only the selected interval. Importing the complete file later can create a separate meeting.

If Bluetooth is unavailable, open the HTTPS page in Chrome on macOS, Windows, ChromeOS or Android. You can also select **Import audio file**. If the recorder appears as a drive, use [USB recorder or SD card](#usb-recorder-or-sd-card). These import methods have separate histories.

## Comu

Select **Comu** to import audio exported from the app. To test account setup, build with `VITE_COMU_PREVIEW=1`. Keep this option off for production until a Japanese account and device have passed verification. Follow the [Comu instructions](https://openapi.comu.com/api-key-apply.html) to create a key. Enter the key in the setup form. Never include it in build settings. The Worker uses the existing encrypted credential store.

Select **Choose notes**, select the notes, then review the import. The Worker requests transcripts and summaries only. If a note is incomplete, wait for Comu to finish and try again. Use **More recorders** for other devices. Saved devices stay in the main list.

## Connect a recorder

Open **Recorders**. Select the brand of your recorder. Then select the task. If the setup form opens, give the account or device a name. For a saved destination, choose **Unassigned** or a folder you own and can edit. Doway opens the browser picker directly. You can select a shared project with edit access for an individual Doway import. This choice does not change a saved destination. Imported meetings inherit workspace and project visibility. A deleted, transferred or inaccessible saved destination stops future imports until you edit it. Audio without imported text starts ordinary transcription and may incur charges.

With **Cloudflare Access**, each verified email or service identity has a separate connection list. Even admins cannot manage someone else's connections. With **APP_PASSWORD**, everyone signs in as `everyone` and can use, edit, rotate or delete every shared connection. Setting either Access variable disables password authentication. Both Access settings are needed to verify sign-in. Changing modes hides connections from the other mode and stops their background access without reassigning them.

For recorders with a setup form, select **Save settings** to add the recorder. For Omi Bluetooth, select **Choose Omi and record** instead. Select **Stop and review**. Check the destination and select **Import recording**. The **Saved** label means that OpenMimi has stored the settings. It does not indicate a live device connection.

Use one connection for each vendor account. To add a second method, open **Settings → Edit** on that recorder. Use the same connection for automatic delivery and manual sync to prevent duplicate imports. File selection, device permissions and local session keys stay on your device. Use HTTPS or localhost for the browser controls.

* **Pocket** — Create a key in Settings → Developer → API keys. For audio, allow up to 16 distinct, exact lowercase public DNS hostnames supplied by your provider. Leave the list empty for text only. For push, copy the vendor user ID and optional organization ID from the webhook setup. The unofficial PKT01 path requires explicit consent, supported firmware and an authorized device key file at import time.
* **Omi** — Create an API key in developer settings, use your integration UID for push or select **Record with Bluetooth** for direct capture.
* **Plaud** — See [Plaud Cloud](#plaud-cloud) for sign-in and manual selection. Advanced users can supply a Plaud MCP token or use the local bridge.
* **Nothing Ear (note)** — Get the HTTPS endpoint and token from Essential MCP setup. Enter your account's actual read tool names and any custom field mappings.
* **OneMira C1** — Choose OKF files, use the local MCP bridge or enter the HTTPS URL and token from your hosted server settings.
* **Seeed reSpeaker Clip** — Connect by USB and choose a recording on the mounted drive.
* **Doway** — Use [Doway Bluetooth](#doway-bluetooth) for saved recordings. X Note also supports a live copy.
* **HiDock** — Check the model and firmware, close companion apps and explicitly opt into both unofficial and experimental access. See [hardware boundaries](#hardware-boundaries).

Use only trusted public HTTPS service URLs. Keep credentials out of addresses, names and mapping fields. Custom ports, IPs, local names, your app origin, queries and fragments are rejected for hosted MCP. Changing the endpoint or any Essential mapping requires entering a new token and resets the saved sync position. Renewing a credential alone keeps the sync position. Enter the raw credential without a Bearer prefix. Leave the password field blank to keep a saved credential. To clear it, remove the hosted method or enable a supported local alternative. Select **Remove recorder** to remove the last method. See the [vendor references](research/voice-recorder-adapters.md).

For cloud accounts, **Settings → Test connection** checks the destination and configuration. Pocket requests page 1 of public recordings with limit 1. Omi lists conversations with offset 0 and limit 1. Hosted MCP initializes a session, lists tools, checks for the required read tools and closes the session. It makes no tool calls. Test discards results, downloads no audio and leaves meetings and sync positions alone. This button is unavailable for device-only and webhook-only setups. A saved connection starts untested. Last sync advances on successful pull, sync, event or live import jobs only.

On a reconnect warning, renew the credential with the provider, edit and test again. There is no automatic OAuth renewal. For unsupported responses check tool mappings and firmware. Retry temporary failures later. Reload after a conflicting edit or lost response before making more changes. Webhook secrets and bridge tokens appear **once**. Copy them to a password manager immediately. Rotate a lost proof.

### Management API

Use a signed-in session and the mutation headers below. JSON objects are limited to 64 KiB. [Shared types](../shared/recorders/connections.ts) define the fields. The catalog returns `managedBy: "user"` or `"env"`, with presence flags for saved user secrets. An `envError` warning means the server profiles could not be parsed.

| Route under `/api/recorders` | Action |
| --- | --- |
| `POST /connections` | Send `label`, `provider`, `paths` and optional `options` and `credentials`. Returns 201 with the connection and any new webhook URL and proof. |
| `PATCH /connections/:id` | Send changes and the displayed `revision`. Provider is immutable. Omit credentials to preserve, use null to clear. Replace paths, host lists and tool mappings as units. Explicitly clear options that no longer apply. |
| `POST /connections/:id/test` | Send `{}`. Returns `checked` as `vendor` or `configuration`. |
| `POST /connections/:id/rotate-webhook` | Send `{}` to replace a webhook secret. |
| `POST /connections/:id/bridge-token` | Send `{"replace":false}` for first issuance or `{"replace":true}` after confirming replacement. On 409, refresh the catalog before trying again. |
| `DELETE /connections/:id/bridge-token` | Revoke immediately. No body. |
| `DELETE /connections/:id` | Disconnect. No body. |

For webhook rotation, bridge token issuance, replacement or revocation, and disconnect, send the displayed connection revision as a quoted `If-Match` header, for example `If-Match: "3"`. A missing or stale revision returns 409. Refresh the catalog and confirm the action again.

**Settings → Remove recorder** stops deliveries and bridge access, cancels pending recorder jobs, discards captures and removes saved credentials and sync positions. Imported meetings, files, committed identities and tombstones remain. Work already committed or sent for transcription can finish. Remove obsolete vendor callbacks and Access policies. Reconnecting or switching from server configuration creates a new ID and can import duplicates. Keep edits on the same connection for the same vendor account. Never run both configurations for that account.

## Support matrix

Each path has its own ID in [the catalog](../shared/recorders/catalog.ts). Official describes the source of the interface. It does not imply vendor endorsement or certification. Protocol tests use synthetic fixtures and mock transports. No physical firmware or live vendor account was available for verification.

| Family and path ID | Mode and content | Standing | Status |
| --- | --- | --- | --- |
| USB or SD card `storage-files` | Browser file or folder selection | Local | PCM WAV and MP3 |
| Comu `comu-rest` | Account transcripts and summaries | [Comu API](https://openapi.comu.com/) | Preview |
| Plaud `plaud-mcp` | Plaud Cloud sign-in, sync and file selection with available audio, transcripts and notes. Manual MCP and local bridge also supported. | Official | Implemented |
| Plaud `plaud-cli` | Local CLI audio download, portable Developer API helper | Official | Implemented |
| Plaud `plaud-embedded` | Partner SDK | Official | Stub, all capabilities off |
| Omi `omi-rest` | Conversations, memories and daily summaries | Official | Implemented |
| Omi `omi-push` | Memory, day, real-time transcript and PCM audio webhooks | Official | Implemented |
| Omi `omi-gatt` | Live BLE audio with an injected decoder for Opus | Official | Implemented Web Bluetooth and protocol |
| Pocket `pocket-rest` | HeyPocket recordings, transcript, summaries and optional audio | Official | Implemented |
| Pocket `pocket-push` | Signed transcript and summary deliveries | Official | Implemented |
| Pocket `pocket-libre` | PKT01 BLE and Wi-Fi AP MP3 | Unofficial | Implemented BLE picker and AP protocol, opt-in |
| Seeed Studio `clip-usb` | reSpeaker Clip mass storage to Ogg Opus, AT control helpers | Official | Implemented |
| Nothing Ear (note) `essential-mcp` | Configured Essential MCP transcript, minutes and tasks | Official | Implemented client, requires a compatible schema |
| OneMira C1 `onemira-okf` | Local Markdown with optional WAV | Official | Implemented |
| OneMira C1 `onemira-mcp` | Local or hosted MCP, transcript and minutes | Official | Implemented |
| Doway `doway-gatt` | Saved MP3 files, live copy and verified cleanup on X Note | Unofficial, experimental | Web Bluetooth. Tested on X Note `228344`. |
| HiDock `hidock-jensen` | Jensen USB list and download, MP3 inside HDA | Unofficial, experimental | Implemented WebUSB and protocol, dual opt-in |

## MCP profiles

* Plaud uses `https://mcp.plaud.ai/mcp` and the read tools `list_files`, `get_file`, `get_transcript` and `get_note`. After sign-in, OpenMimi can download audio when Plaud supplies a signed link. For other connections, use the CLI or the separate `plaudDeveloperAudio` helper with an authorized Developer API bearer. The helper resolves the presigned URL for a file ID and allows refresh after 24 hours. Embedded access requires Plaud B2B onboarding, exclusive app binding, a partner client ID and secret and a per-user token. The native iOS and Android SDKs are outside this distribution.
* For Nothing Essential enter the Essential MCP token. Set `endpoint` to the provider's HTTPS MCP URL and set `tools` from the subscribed account's advertised read tools. For example, `{"list":"list_notes","detail":"read_note","idArg":"note_id","itemsField":"notes"}` is illustrative. Check the actual names and schema first. Optional fields include `transcript`, `summary`, `tasks`, `idField`, `cursorArg`, `transcriptField` and `summaryField`. The client expects a list object with optional `nextCursor`, matching detail ID and plain text or structured segments. It has no audio path.
* For hosted OneMira supply a trusted HTTPS `endpoint` and your server token. Local servers can run through the bridge. The client reads structured `mira_sessions`, `mira_session_read` and `mira_segments` responses. It falls back to `mira_sessions` with action `show` when the dedicated reader is absent. Active sessions are skipped. The local bridge also reads the standalone server’s Markdown fallback. Use the file picker if a server exposes a different format.
* Use only trusted read-only servers. The client initializes the session, discovers tools and checks requested arguments. Missing tools and tools marked destructive or writable fail closed. Essential also requires every mapped tool to advertise `annotations.readOnlyHint: true`. Mapping a name cannot establish that a server is safe.

## Pull and sync

All routes below use the signed-in OpenMimi session. Include `X-Requested-With: openmimi` on mutations and `Content-Type: application/json` on JSON requests. Replace `:source` with the configured ID.

| Method and route | Operation |
| --- | --- |
| `GET /api/recorders` | Catalog, current user's sources, availability, reasons and checkpoint status |
| `POST /api/recorders/:source/list` | Preview references. Pass the returned `next` as `cursor` for the following page. |
| `POST /api/recorders/:source/pull` | Import one `externalId` |
| `POST /api/recorders/:source/sync` | Import one page and advance the saved cursor on success |
| `GET /api/recorders/jobs/:id` | Read the owner's job state and results |

Start with `{}` for a preview. Page size `limit` defaults to 10 and is capped at 20. Omi accepts `kind` values `conversations` (default), `memories` and `daily-summaries`. Where supported, filter with `start` and `end` dates in YYYY-MM-DD format and Pocket `tags` as an array of IDs. To pull a Pocket recording with audio, send the following body.

```json
{"externalId":"RECORDING_ID","selection":{"audio":true,"transcript":true,"summary":true}}
```

Transcript and minutes default on. Audio defaults off. Use `selection.summaryId` for a particular Pocket summary. Pull and sync return HTTP 202 with a `job` ID. Poll until `done` or `failed`. A completed import can still have transcription in progress. Repeat the same sync while `result.next` exists. Changing the query or selection starts a separate checkpoint. Use `restart: true` to rescan from the beginning. Retry the same selection after a failure. Revisit skipped, still-processing records later.

## Webhooks

Enable push and copy the URL and one-time secret separately. The base URL is `https://<app>/api/hooks/recorders/:provider/:webhookId`. The ID routes a delivery. It grants no access by itself. Set `APP_URL` to the public HTTPS app origin. If this setting is missing or invalid, the catalog hides callback URLs and other connections stay available. When unset, creation and **Rotate secret** can still display the callback using a validated HTTPS request origin. Localhost is for development. Allow Access Bypass only for exact callback paths in use under `/api/hooks/recorders/`. Keep the rest of the API protected. If a sender cannot set the Omi token and UID or use your Pocket signing secret, use an authenticated relay or leave push off.

**Rotate secret** keeps the URL stable and accepts the immediate predecessor for five minutes. A second rotation displaces that predecessor immediately. Changing UID or Pocket organization issues a new URL and proof with no grace. Disabling push invalidates both immediately. Omi UID changes and disabling push discard open captures.

| Path under `/api/hooks/recorders` | Input |
| --- | --- |
| `/pocket/:webhookId` | HeyPocket JSON with a matching user and configured organization |
| `/omi/:webhookId/memory?uid=UID` | Memory Creation conversation JSON. The base URL with `?uid=UID` also accepts memory events. |
| `/omi/:webhookId/day?uid=UID` | Day Summary JSON. Exactly one matching UID is required for all Omi events. |
| `/omi/:webhookId/transcript?uid=UID&session_id=SESSION` | Real-Time Transcript segments with relative start and end seconds |
| `/omi/:webhookId/audio?uid=UID&sample_rate=16000` | Audio Bytes, mono signed PCM16 little-endian, `application/octet-stream` |

Pocket requires `X-HeyPocket-Timestamp` as 13-digit Unix milliseconds within five minutes and `X-HeyPocket-Signature` as 64 hex characters. Web Crypto verifies HMAC-SHA256 over the timestamp, a literal dot and the exact raw body bytes before JSON parsing. Proxies must preserve whitespace and encoding.

Omi requires the shared secret in `X-OpenMimi-Webhook-Token`. If an integration cannot set this header, use a trusted authenticated relay or leave push disabled. Never put the token in a URL. For live input, first call signed-in `POST /api/recorders/:source/live/start` with `{"sessionId":"SESSION"}`. Save the returned `capture`. There is one active capture per source. Changing the destination folder or UID, or disabling push, discards unfinished captures. Include `session_id` on audio when available. Without it audio goes to the currently open capture, so drain old deliveries before starting another. Use a stable `X-Delivery-Id` for retries. Identical PCM bytes can represent real repeated silence. Finish with signed-in `POST /api/recorders/:source/live/:capture/finish` and `{}`. The job assembles a standalone recording. A later vendor conversation has a separate identity.

Send JSON as `application/json` up to 4 MiB. Live transcript deliveries together must fit within 4 MiB per capture. Audio chunks must be even-sized and at most 1 MiB. An accepted job or chunk returns 202, a duplicate or ignored event returns 204. Invalid proof returns 401. A closed or mismatched capture returns 409. Back off on 429. Provider deletion events never delete meetings.

## Local bridge

From the repository root after installing the app, use Node 22+ and run `npm --prefix bridge ci` and `npm --prefix bridge run build`. Select the saved recorder and expand **Settings → Advanced & bridge** and choose **Generate bridge token**. Set `OPENMIMI_URL` to the trusted HTTPS origin and inject `OPENMIMI_BRIDGE_TOKEN` privately. Set `CONNECTION_ID` to the copied connection ID. Keep tokens out of command arguments, logs, shell history and vendor tools. Remove legacy cookie and user variables. The client pins the origin and connection, rejects redirects and skips the session request. `--list` only contacts local tools.

```sh
node bridge/dist/main.js "$CONNECTION_ID" plaud --list
node bridge/dist/main.js "$CONNECTION_ID" plaud FILE_ID
node bridge/dist/main.js "$CONNECTION_ID" plaud-audio FILE_ID
node bridge/dist/main.js "$CONNECTION_ID" onemira SESSION_ID
node bridge/dist/main.js "$CONNECTION_ID" okf /path/session.md /path/session.wav
node bridge/dist/main.js "$CONNECTION_ID" clip /path/recording.opus
```

This token permits imports, possible transcription charges and eligible audio attachments for the selected connection. Rotation, revocation, folder changes and changes to permitted local methods invalidate it immediately. Revoke unused tokens.

Behind Access, use a narrow Service Auth policy for the three upload routes below. Set both `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` in token mode. The client sends these only to the pinned app origin. Access can block traffic before the Worker. Service credentials alone never select a connection owner. Limit service scope because the app also recognizes service identities by common name. A bypass restricted to these exact upload paths still requires the Worker token and may prevent browser Access assertions there. Never bypass all of `/api/recorders` or `/api`.

Install and sign in to the relevant vendor executable separately (`plaud`, `plaud-mcp` or `mira mcp serve`). For Plaud audio set `PLAUD_AUDIO_HOST` to the exact expected download hostname. The CLI downloads into a private temporary directory and removes it after upload. Select combined material on first import when possible. Repeating an import with audio alone does not automatically attach it to existing notes.

For Clip and OneMira, the browser file picker also works in a secure context. Choose only the files you intend to upload. A OneMira Markdown file needs YAML frontmatter with a stable `session_id` or `id` (filename fallback), optional `title` and `started_at`, and sections such as `## Transcript` and `## Summary`. A matching WAV is optional and must have the same basename. Metadata cannot direct the reader to open arbitrary files. Raw packets have no pre-skip metadata, so the Ogg writer sets pre-skip to zero. Clip files contain repeated little-endian two-byte lengths and Opus packets. The file helper limits input to 128 MiB and assembled Ogg output to 256 MiB and 500,000 pages.

### Bridge API

Send `X-Requested-With: openmimi-bridge` and `X-Recorder-Bridge-Token` on every upload request. The token cannot access lists, jobs, sync, live controls, management, sessions or general APIs. The portable [uploader](../shared/recorders/bridge.ts) handles multipart handshakes. A minimal text request to `POST /api/recorders/:source/import` for OneMira OKF is

```json
{"recording":{"kind":"sessions","externalId":"session-7","title":"Planning","createdAt":1736470800000,"language":"en","segments":[{"speaker":"a","text":"Review the draft."}],"speakers":{"a":"Ana"}}}
```

Use Unix milliseconds for creation and seconds for spans. Omit both times on an untimed line. Use the [normalized contract](../shared/recorders/types.ts) for minutes and translations. Metadata is limited to 4 MiB, individual D1 values to 1 MiB and transcripts to 20,000 lines. The server resolves the owner, source and destination.

For signed-in imports to user-managed connections, include an outer `expectedFolderId` with the folder ID shown when capture or file selection began, or `null` for Unassigned. A mismatch returns 409 before reservation. The browser keeps the recording in memory on this page so you can review the refreshed destination and retry or discard it. Leaving the page loses this copy. Token uploads can omit the field because changing folders revokes the token.

1. For audio add `recording.audio` with `filename`, `contentType` and byte `size` up to 4 GiB. Supply a stable `createdAt` and an outer `attempt` UUID. Send only a manifest. To explicitly attach audio to an existing text import without public links, add outer `attach: true`.
2. With a returned `claim`, PUT numbered parts starting at 1 to `/api/recorders/:source/uploads/:id/parts/:n`. Send `X-Recorder-Claim` and an exact length. Each part is 8 MiB except the last.
3. POST `{recording, parts}` with the same claim to `/api/recorders/:source/uploads/:id/finish`. Use the original manifest and ordered part responses. Retry a lost response by reserving with the same attempt and manifest. A competing attempt receives `pending` without a claim.

### Hardware boundaries

The [portable ports](../shared/recorders/ports.ts) separate protocol code from OS access. Use a trusted local host, an explicit device selection and a bounded, abortable notification queue. Close sessions, disconnect and eject storage safely. Hardware parsing stays local until you submit a recording. The Worker cannot access nearby devices.

Open **Recorders** in a secure context with Web Bluetooth for Doway, Omi or Pocket and WebUSB for HiDock.

For Omi, select **Choose Omi and record**. Select your device in the browser. The recording timer starts when OpenMimi receives audio. Select **Stop and review**. Check the destination, then select **Import recording** to upload the WAV file. If the upload fails, keep the page open and retry. Select **Discard** to delete the recording. The browser uses WebCodecs for Opus and downsamples 48 kHz output to 16 kHz. For Pocket choose the date and a local text file containing only the session key. For Pocket and HiDock, select **Choose device**. Select a file from the list to import it. Cancel to disconnect. These in-memory helpers cap input audio at 256 MiB. AP access requires a host implementation of `WifiApTransport` with raw TCP support. The browser uses BLE only.

* Omi uses the `19b10000` service, strips three header bytes per notification and reads the codec before capture. ID 0 is PCM16, 1 assumes signed PCM8, 20 and 21 require a per-stream Opus decoder producing 160 or 320 samples at 16 kHz.
* Pocket requires `unofficial: true`, firmware 1.7.x or 1.8.x and an authorized local 16-character alphanumeric key for `APP&SK&`. Only the V9 Wi-Fi module is supported for AP transport. Join the device network explicitly and restore the prior network after closing. The parser requires aligned mono 16 kHz Layer III frames.
* Clip exposes BLE service `6E400001-B5A3-F393-E0A9-E50E24DCCA9E`. Keep JSON AT responses separate from binary notifications. Recording controls require explicit BLE opt-in.
* Doway sets `experimental: true` and `unofficial: true` when you select **Import over Bluetooth**. Set both flags for a server profile. The picker uses name prefixes and service `B0B0` for discovery. The browser checks the command, reply and file characteristics (`B0B1`, `B0B2` and `B0B4`). It validates the device replies and acknowledges the current firmware. The serial number stays in browser memory. The browser checks the file size, the completion reply and the MP3 frames. On reconnect it checks the device, firmware, file size and up to 4 KiB of overlap. The content ID is the SHA-256 hash of the MP3. Only the tested X Note profile can use the live stream (`B0B3`) and delete individual files. The adapter cannot activate a device, change settings or start or stop a recording.
* For cleanup, `POST /api/recorders/doway/imports/:id/verify` compares the original name, size and content ID with the committed import. The Worker reads the original MP3 from object storage and checks its SHA-256 hash. The browser checks the device identity, idle state and file entry in the same connection. The two steps of command `0D` each use the full 14-digit filename. The browser checks both replies and reads the directory again. It does not send a delete request for a folder or a group of files.
* HiDock requires **both** `experimental: true` and `unofficial: true` on the source and protocol profile. Supply a known model and firmware. The gate accepts H1E 6.2.5 or 6.3.0 and P1 1.2.26 or 1.4.x with recognized USB identifiers. Use a single owner and close companion apps first. The Jensen client only lists and downloads. Extraction accepts frame-aligned MP3 in `.hda` and rejects unknown wrappers or trailers. No automatic probes, erase commands or transcoder are included.

## Storage, privacy and recovery

Imported words or minutes produce a ready meeting. Text-only records have `text/plain`, zero bytes and no R2 audio object. Audio with imported text skips speech and minutes generation. Audio alone uses the ordinary processing Workflow, including configured external providers, notification settings and possible charges. Re-transcribing later replaces imported text, minutes, translations and saved minutes versions. Backfills keep the source date and begin retention at import time.

D1 deduplicates by principal, provider, source, kind and hashed external ID. A newer dated Pocket snapshot can fill missing material on a pristine meeting without public links. Edited records are preserved.

Permanent deletion keeps a tombstone to prevent automatic imports. Restarting a sync preserves that protection. When you manually select a Doway or Plaud Cloud file, the import can replace its own tombstone. The reservation and the replacement occur in one database operation. Restore a meeting that is still in Trash.

For other sources, to intentionally forget a tombstone, disable the source and back up D1. Verify the exact user, provider, source, kind and hashed external ID. Remove only the matching `state = 'tombstone'` row from `recorder_items` before you enable the source again.

Webhook snapshots and live chunks use private R2 staging. Successful jobs clear their staged data. The daily sweep handles abandoned uploads and staging older than 24 hours and removes job records older than seven days. Review failed jobs and R2 storage after enabling a source. A failed receipt can be retried. Successful receipts suppress replays during job retention.

Run `npm run typecheck`, `npm test`, `npm run build` and the equivalent commands in `bridge/`. Check [third-party notices](third-party-notices.md) before shipping additional hardware or codec bindings.

## Operator rollout and recovery

**Before merging to an auto-deployed branch or updating a running Worker**, verify the Worker, account, D1 database and environment. Record a D1 Time Travel recovery point or protected backup. Rehearse on populated staging. Retain the two existing recorder secrets.

1. For hosted credentials and webhooks, generate a separate 32-byte key per environment with `openssl rand -base64 32`. Keep the full `k1:<output>` ring in a password manager separate from D1. Check `npx wrangler secret list` first. Preserve any existing ring. Supply the complete value interactively using `npx wrangler secret put ENCRYPTION_KEY` and verify the binding name. Use a different development key in ignored `.dev.vars`. Never expose it to Vite. A local-only installation can omit it. Missing or malformed rings return 503 on secret use. Listing, local ingestion, token management, full credential removal, disconnect and deprecated env sources work without it.
2. Run `npx wrangler d1 migrations apply DB --local`. Check `npx wrangler d1 migrations list DB --remote` on each reviewed target, then run `npx wrangler d1 migrations apply DB --remote` **before new code receives traffic**. Verify migrations through 0032, `recorder_connections`, its indexes, the `recorder_maintenance` cursor, old row counts and `PRAGMA foreign_key_check`. Stop on failure. The initial migration step of `npm run deploy` tolerates errors for bootstrap. Migration 0032 adds Doway to the provider list. It copies the rows and rebuilds the indexes on the connection table. Back up the database before the upgrade.
3. Verify `DB`, `FILES`, `RECORDER_LIMIT`, `RECORDER_SYNC`, `PROCESS`, daily cleanup and public HTTPS `APP_URL`. On a fresh button deployment let provisioning create resources, then check migrations and set the secret before enabling hosted connections. Follow the separate [large recording policy](../README.md#who-can-sign-in) for ElevenLabs. Smoke-test a legacy source, a local file, hosted Test and sync, rejected and accepted deliveries, token upload and revocation and cross-user denial using consenting test accounts.

### Key rotation

The Worker uses `ENCRYPTION_KEY` as the application keyring. It uses HKDF-SHA-256 to derive separate keys for each integration, purpose and key ID. Recorder credentials, current webhook secrets and previous webhook secrets each have a different key. Calendar refresh tokens still use the calendar provider’s client secret.

Each credential object and webhook secret uses AES-256-GCM with a fresh 12-byte IV and authentication data binding owner, connection, provider, purpose and key ID. A D1 copy alone cannot reveal these values. A compromised Worker can read active secrets. Bridge tokens use a SHA-256 hash only.

The ring contains comma-separated `id:base64` entries. IDs are case-sensitive, unique and limited to 1–32 letters, digits, underscores or hyphens. Use standard padded base64. Distribute `k1:<old>,k2:<new>` to every consumer before switching writes to `k2:<new>,k1:<old>`. The first entry writes. Reads require the exact stored ID and key. After retention cleanup, the daily sweep clears expired previous secrets and attempts up to two pages of 25 connections, re-encrypting at most 25 rows. It saves its place in D1 and wraps at the end so unreadable rows cannot block later connections. Check all integrations that use this keyring before removing an old key. For recorders, check the counts below, including idle connections.

```sql
SELECT credentials_key_id, webhook_secret_key_id, previous_webhook_secret_key_id, count(*)
FROM recorder_connections GROUP BY 1, 2, 3;
```

Keep recovery keys for the backup and rollback period. On decryption errors restore the protected ring first. If lost permanently, replace affected credentials and recreate push bindings. Never log or export decrypted values. To roll back, pause deliveries and bridges, drain or stop D1-backed jobs and restore the prior Worker and frontend. Keep migrations 0020 through 0022, the entire keyring, legacy configuration and meeting files. The old resolver sees only env IDs. Restore compatible code and keys before resuming new callbacks.

## Deprecated server configuration

Existing `RECORDER_SOURCES` and `RECORDER_CREDENTIALS` remain read-only in the UI. They keep their IDs, callbacks, sync history and import identity. There is no automatic migration. A malformed fallback triggers a warning while user connections remain visible.

Use `npx wrangler secret put RECORDER_SOURCES` and paste a JSON array. For development use the same JSON on one line per variable in the ignored `.dev.vars` file. This example assumes shared-password sign-in.

```json
[
  {"id":"vault","userId":"everyone","paths":["onemira-okf","onemira-mcp"],"local":true},
  {"id":"clip","userId":"everyone","paths":["clip-usb"]},
  {"id":"desk","userId":"everyone","paths":["plaud-mcp","plaud-cli"],"local":true},
  {"id":"pendant","userId":"everyone","uid":"OMI_USER_ID","paths":["omi-rest","omi-push"]},
  {"id":"pocket","userId":"everyone","uid":"POCKET_USER_ID","paths":["pocket-rest","pocket-push"],"audioHosts":["exact.bucket.example.com"]}
]
```

* Have the owner sign in once. With Cloudflare Access use their exact `me.id` from `GET /api/session` for `userId`. In password mode everyone shares the same identity, sources and meetings. Never use an email or vendor ID for the OpenMimi user.
* Use one stable `id` per provider account or device, up to 64 letters, digits, underscores or hyphens. Keep matching webhook and pull paths on that same source. Use a fresh ID for a different account. Changing an ID creates a new deduplication scope.
* Optional `folderId` requires edit permission and inherits project access. Otherwise workspace defaults apply. Use `disabled: true` to suspend a source. Use `local: true` to accept local submissions for a dual-mode MCP path. Local-only paths already accept uploads.
* Bind push sources to a vendor `uid` and optionally Pocket `organization`. List exact trusted Pocket download hostnames in `audioHosts`. An empty list disables cloud audio. Redirects are rejected. Signed media URLs are short-lived credentials. Keep them out of logs, meeting links and import JSON.

Use `npx wrangler secret put RECORDER_CREDENTIALS` with a JSON object keyed by source ID. Replace the placeholders and omit unused entries. Keep the complete object when rotating a key.

```json
{
  "pendant":{"OMI_API_KEY":"<developer key>","OMI_WEBHOOK_SECRET":"<unique random token>"},
  "pocket":{"POCKET_API_KEY":"<API key>","POCKET_WEBHOOK_SECRET":"<signing secret>"},
  "desk":{"PLAUD_MCP_ACCESS_TOKEN":"<OAuth access token>"}
}
```

Credentials stay on the Worker or in the selected local tool. Rotate webhook secrets by setting the new current value, `PREVIOUS_WEBHOOK_SECRET` and `ROTATED_AT` (Unix milliseconds as a string) on that source. The old key is accepted for five minutes. Remove it afterwards. Renew expired bearer tokens with the provider and replace the entry on a `reconnect` result. There is no automatic OAuth renewal.

Configure an additional source as needed. The examples use shared-password mode.

```json
[
  {"id":"live","userId":"everyone","paths":["omi-gatt"]},
  {"id":"pkt","userId":"everyone","paths":["pocket-libre"],"firmware":"1.8.9","unofficial":true},
  {"id":"card","userId":"everyone","paths":["doway-gatt"],"unofficial":true,"experimental":true},
  {"id":"dock","userId":"everyone","paths":["hidock-jensen"],"model":"H1E","firmware":"6.3.0","unofficial":true,"experimental":true}
]
```

### Legacy callbacks

Both `/api/hooks/recorders` and `/api/recorders/hooks` still serve `/pocket/:source` and `/omi/:source/{memory,day,transcript,audio}` with the proofs described above. Only legacy day events may omit UID. The canonical prefix also accepts `/pocket` or `/omi` (memory) when exactly one enabled server push source matches that provider. No search across credentials is performed.

### Legacy cookie client

Set `OPENMIMI_URL` to the trusted HTTPS origin, `OPENMIMI_USER` to the signed-in principal ID and `OPENMIMI_COOKIE` to that site's session cookie header value in a private environment. Treat the cookie as full account access, avoid shell history and unset it after use. The bridge checks the principal and reads the catalog to capture the destination before reading files. Renew the session if it expires.

```sh
cd bridge
node dist/main.js vault okf /path/session.md /path/session.wav
node dist/main.js clip clip /path/recording.opus
node dist/main.js desk plaud --list
node dist/main.js desk plaud FILE_ID
node dist/main.js desk plaud-audio FILE_ID
node dist/main.js vault onemira --list
node dist/main.js vault onemira SESSION_ID
```
