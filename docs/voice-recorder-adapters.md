# Voice recorder adapters

Use **Recorders** to sync a configured account or import selected files. Start with one recording whose participants consent to the import and its destination. Review workspace visibility and transcription costs before enabling unattended deliveries.

## Support matrix

Each path has its own ID in [the catalog](../shared/recorders/catalog.ts). Official describes the source of the interface. It does not imply vendor endorsement or certification. Protocol tests use synthetic fixtures and mock transports. No physical firmware or live vendor account was available for verification.

| Family and path ID | Mode and content | Standing | Status |
| --- | --- | --- | --- |
| Plaud `plaud-mcp` | Remote or stdio MCP, transcript and notes | Official | Implemented |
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
| HiDock `hidock-jensen` | Jensen USB list and download, MP3 inside HDA | Unofficial, experimental | Implemented WebUSB and protocol, dual opt-in |

## Configuration

Apply `npx wrangler d1 migrations apply DB --remote` before deploying the Worker with the `RECORDER_SYNC` Workflow and `RECORDER_LIMIT` binding in `wrangler.jsonc`. Sources default to off. Set `APP_URL` to the public HTTPS app origin for background transcription, especially recordings over 99 MiB. Follow the [Access setup](../README.md#who-can-sign-in) for large ElevenLabs requests.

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

### MCP profiles

* Plaud uses `https://mcp.plaud.ai/mcp` and the read tools `list_files`, `get_file`, `get_transcript` and `get_note`. For audio use the CLI or the separate `plaudDeveloperAudio` helper with an authorized Developer API bearer. The helper resolves the presigned URL for a file ID and allows refresh after 24 hours. Embedded access requires Plaud B2B onboarding, exclusive app binding, a partner client ID and secret and a per-user token. The native iOS and Android SDKs are outside this distribution.
* For Nothing Essential supply `ESSENTIAL_MCP_TOKEN` in the credentials entry. Set `endpoint` to the provider's HTTPS MCP URL and set `tools` from the subscribed account's advertised read tools. For example, `{"list":"list_notes","detail":"read_note","idArg":"note_id","itemsField":"notes"}` is illustrative. Check the actual names and schema first. Optional fields include `transcript`, `summary`, `tasks`, `idField`, `cursorArg`, `transcriptField` and `summaryField`. The client expects a list object with optional `nextCursor`, matching detail ID and plain text or structured segments. It has no audio path.
* For hosted OneMira supply a trusted HTTPS `endpoint` and `ONEMIRA_MCP_TOKEN`. Local servers can run through the bridge. The client reads structured `mira_sessions`, `mira_session_read` and `mira_segments` responses. It falls back to `mira_sessions` with action `show` when the dedicated reader is absent. Active sessions are skipped. The local bridge also reads the standalone server’s Markdown fallback. Use the file picker if a server exposes a different format.
* Use only trusted read-only servers. The client initializes the session, discovers tools and checks requested arguments. Missing tools and tools marked destructive or writable fail closed. Mapping a name cannot establish that a server is safe.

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

Use HTTPS POST to the exact paths below. For Access, create a Bypass application restricted to each configured path, for example `mimi.example.com/api/hooks/recorders/pocket/pocket`. Keep the general API behind Access. These handlers run before browser middleware and require provider proof even with a valid browser session. The alternate prefix `/api/recorders/hooks` reaches the same handlers. Enable only the callbacks you use.

| Path under `/api/hooks/recorders` | Input |
| --- | --- |
| `/pocket/:source` | HeyPocket JSON with a matching user and configured organization |
| `/omi/:source/memory?uid=UID` | Memory Creation conversation JSON |
| `/omi/:source/day` | Day Summary JSON. A supplied `uid` must match. |
| `/omi/:source/transcript?uid=UID&session_id=SESSION` | Real-Time Transcript segments with relative start and end seconds |
| `/omi/:source/audio?uid=UID&sample_rate=16000` | Audio Bytes, mono signed PCM16 little-endian, `application/octet-stream` |

Pocket requires `X-HeyPocket-Timestamp` as 13-digit Unix milliseconds within five minutes and `X-HeyPocket-Signature` as 64 hex characters. Web Crypto verifies HMAC-SHA256 over the timestamp, a literal dot and the exact raw body bytes before JSON parsing. Proxies must preserve whitespace and encoding.

Omi requires the shared secret in `X-OpenMimi-Webhook-Token`. If an integration cannot set this header, use a trusted authenticated relay or leave push disabled. Never put the token in a URL. For live input, first call signed-in `POST /api/recorders/:source/live/start` with `{"sessionId":"SESSION"}`. Save the returned `capture`. There is one active capture per source. Include `session_id` on audio when available. Without it audio goes to the currently open capture, so drain old deliveries before starting another. Use a stable `X-Delivery-Id` for retries. Identical PCM bytes can represent real repeated silence. Finish with signed-in `POST /api/recorders/:source/live/:capture/finish` and `{}`. The job assembles a standalone recording. A later vendor conversation has a separate identity.

Send JSON as `application/json` up to 4 MiB. Live transcript deliveries together must fit within 4 MiB per capture. Audio chunks must be even-sized and at most 1 MiB. An accepted job or chunk returns 202, a duplicate or ignored event returns 204. Invalid proof returns 401. A closed or mismatched capture returns 409. Back off on 429. Provider deletion events never delete meetings.

## Local bridge

From the repository root after installing the app, use Node 22+ and run `npm --prefix bridge ci` and `npm --prefix bridge run build`. Set `OPENMIMI_URL` to the trusted HTTPS origin, `OPENMIMI_USER` to the signed-in principal ID and `OPENMIMI_COOKIE` to that site's session cookie header value in a private environment. Treat the cookie as full account access, avoid shell history and unset it after use. The bridge checks the principal before reading files. Renew the session if it expires.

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

Install and sign in to the relevant vendor executable separately (`plaud`, `plaud-mcp` or `mira mcp serve`). For Plaud audio set `PLAUD_AUDIO_HOST` to the exact expected download hostname. The CLI downloads into a private temporary directory and removes it after upload. Select combined material on first import when possible. Repeating an import with audio alone does not automatically attach it to existing notes.

For Clip and OneMira, the browser file picker also works in a secure context. Choose only the files you intend to upload. A OneMira Markdown file needs YAML frontmatter with a stable `session_id` or `id` (filename fallback), optional `title` and `started_at`, and sections such as `## Transcript` and `## Summary`. A matching WAV is optional and must have the same basename. Metadata cannot direct the reader to open arbitrary files. Raw packets have no pre-skip metadata, so the Ogg writer sets pre-skip to zero. Clip files contain repeated little-endian two-byte lengths and Opus packets. The file helper limits input to 128 MiB and assembled Ogg output to 256 MiB and 500,000 pages.

### Bridge API

The portable [uploader](../shared/recorders/bridge.ts) handles multipart handshakes. A minimal text request to `POST /api/recorders/:source/import` for the vault above is

```json
{"recording":{"kind":"sessions","externalId":"session-7","title":"Planning","createdAt":1736470800000,"language":"en","segments":[{"speaker":"a","text":"Review the draft."}],"speakers":{"a":"Ana"}}}
```

Use Unix milliseconds for creation and seconds for spans. Omit both times on an untimed line. Use the [normalized contract](../shared/recorders/types.ts) for minutes and translations. Metadata is limited to 4 MiB, individual D1 values to 1 MiB and transcripts to 20,000 lines. The server resolves the owner, source and destination.

1. For audio add `recording.audio` with `filename`, `contentType` and byte `size` up to 4 GiB. Supply a stable `createdAt` and an outer `attempt` UUID. Send only a manifest. To explicitly attach audio to an existing text import without public links, add outer `attach: true`.
2. With a returned `claim`, PUT numbered parts starting at 1 to `/api/recorders/:source/uploads/:id/parts/:n`. Send `X-Recorder-Claim` and an exact length. Each part is 8 MiB except the last.
3. POST `{recording, parts}` with the same claim to `/api/recorders/:source/uploads/:id/finish`. Use the original manifest and ordered part responses. Retry a lost response by reserving with the same attempt and manifest. A competing attempt receives `pending` without a claim.

### Hardware boundaries

The [portable ports](../shared/recorders/ports.ts) separate protocol code from OS access. Use a trusted local host, an explicit device selection and a bounded, abortable notification queue. Close sessions, disconnect and eject storage safely. Hardware parsing stays local until you submit a recording. The Worker cannot access nearby devices.

Open **Recorders** in a secure context with Web Bluetooth for Omi or Pocket and WebUSB for HiDock. Configure an additional source as needed. The examples use shared-password mode.

```json
[
  {"id":"live","userId":"everyone","paths":["omi-gatt"]},
  {"id":"pkt","userId":"everyone","paths":["pocket-libre"],"firmware":"1.8.9","unofficial":true},
  {"id":"dock","userId":"everyone","paths":["hidock-jensen"],"model":"H1E","firmware":"6.3.0","unofficial":true,"experimental":true}
]
```

**Connect** opens a device picker. For Omi it starts capture, then **Stop and import** uploads a WAV. The browser uses WebCodecs for Opus and downsamples 48 kHz output to 16 kHz. For Pocket choose the date and a local text file containing only the session key. For Pocket and HiDock select a listed file to import it. Cancel to disconnect. These in-memory helpers cap input audio at 256 MiB. AP access requires a host implementation of `WifiApTransport` with raw TCP support. The browser uses BLE only.

* Omi uses the `19b10000` service, strips three header bytes per notification and reads the codec before capture. ID 0 is PCM16, 1 assumes signed PCM8, 20 and 21 require a per-stream Opus decoder producing 160 or 320 samples at 16 kHz.
* Pocket requires `unofficial: true`, firmware 1.7.x or 1.8.x and an authorized local 16-character alphanumeric key for `APP&SK&`. Only the V9 Wi-Fi module is supported for AP transport. Join the device network explicitly and restore the prior network after closing. The parser requires aligned mono 16 kHz Layer III frames.
* Clip exposes BLE service `6E400001-B5A3-F393-E0A9-E50E24DCCA9E`. Keep JSON AT responses separate from binary notifications. Recording controls require explicit BLE opt-in.
* HiDock requires **both** `experimental: true` and `unofficial: true` on the source and protocol profile. Supply a known model and firmware. The gate accepts H1E 6.2.5 or 6.3.0 and P1 1.2.26 or 1.4.x with recognized USB identifiers. Use a single owner and close companion apps first. The Jensen client only lists and downloads. Extraction accepts frame-aligned MP3 in `.hda` and rejects unknown wrappers or trailers. No automatic probes, erase commands or transcoder are included.

## Storage, privacy and recovery

Imported words or minutes produce a ready meeting. Text-only records have `text/plain`, zero bytes and no R2 audio object. Audio with imported text skips speech and minutes generation. Audio alone uses the ordinary processing Workflow, including configured external providers, notification settings and possible charges. Re-transcribing later replaces imported text, minutes, translations and saved minutes versions. Backfills keep the source date and begin retention at import time.

D1 deduplicates by principal, provider, source, kind and hashed external ID. A newer dated Pocket snapshot can fill missing material on a pristine meeting without public links. Edited records are preserved. Restore a trashed meeting to regain access. Permanent deletion retains a tombstone to prevent reimport. Restarting a sync preserves that protection. To intentionally forget a tombstone, disable the source, back up D1, verify the exact user, provider, source, kind and hashed external ID, and remove only that matching `state = 'tombstone'` row from `recorder_items` before enabling the source again.

Webhook snapshots and live chunks use private R2 staging. Successful jobs clear their staged data. The daily sweep handles abandoned uploads and staging older than 24 hours and removes job records older than seven days. Review failed jobs and R2 storage after enabling a source. To roll back, disable the source, stop its deliveries and pending jobs, remove its Access bypass and retain the additive tables and meeting files.

Run `npm run typecheck`, `npm test`, `npm run build` and the equivalent commands in `bridge/`. Check [third-party notices](third-party-notices.md) before shipping additional hardware or codec bindings.
