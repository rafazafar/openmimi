# Third-Party AI Voice Recorder Hardware & Cloud Adapters — Research Notes

*Researched and verified: December 24, 2026*

This document captures verified vendor APIs, MCP servers, webhook schemas, BLE GATT / USB protocols, file formats, licenses, and caveats for integrating third-party AI voice recorders into `openmimi`.

> **Important Architecture Note for `openmimi`:**
> `openmimi` runs on Cloudflare Workers (Hono + D1 + R2 + Workflows) with a React/Vite frontend and an existing meeting import path (`POST /api/meetings/:id/import`, plus audio upload + transcription workflow).
> - **Cloud Pull / Webhook / Remote MCP adapters** can run directly in the Cloudflare Worker (HTTP `fetch`, webhook ingestion routes, D1 sync state / deduplication, R2 audio storage).
> - **Direct Hardware (BLE GATT, Wi-Fi AP, USB Mass Storage, USB Jensen, Local stdio MCP / OKF directory)** adapters cannot talk to local Bluetooth/USB devices from a Cloudflare Worker; they belong in portable TypeScript protocol/parser modules (usable from a local Node CLI/bridge or browser Web Bluetooth / WebUSB / File System Access API) that normalize recordings/audio/transcripts and push them into `openmimi` via the same normalized adapter contract and HTTP import API.

---

## Tier 1 — Primary Targets (Official APIs, MCPs & Open SDKs)

### 1. Plaud (`Note`, `Note Pro`, `NotePin`, `NotePin S`)

* **Sources verified:**
  * Docs index: https://docs.plaud.ai/llms.txt
  * MCP docs: https://docs.plaud.ai/plaud-mcp-cli/mcp.md (Remote MCP endpoint: `https://mcp.plaud.ai/mcp`, returns HTTP 405 on HEAD indicating live HTTP MCP transport)
  * CLI docs: https://docs.plaud.ai/plaud-mcp-cli/cli.md (`@plaud-ai/cli`)
  * Embedded SDK docs: https://docs.plaud.ai/plaud-embedded/overview.md, https://docs.plaud.ai/plaud-embedded/ios-sdk.md, https://docs.plaud.ai/plaud-embedded/android-sdk.md
  * Official SDK repo: https://github.com/Plaud-AI/plaud-sdk-public
* **Cloud Pull via MCP & CLI (Recommended MVP):**
  * **Plaud MCP** (`https://mcp.plaud.ai/mcp` or local stdio `npx -y @plaud-ai/mcp@latest`):
    * Auth: OAuth via browser sign-in; local tokens stored in `~/.plaud/tokens-mcp.json`.
    * Verified read-only tools: `login`, `logout`, `get_current_user`, `list_files`, `get_file`, `get_note`, `get_transcript`.
    * **Discrepancy vs. Epic:** The official Plaud MCP tool table does **not** expose an audio-download tool. The 24-hour temporary raw audio download URL is exposed via the **Plaud CLI** (`plaud audio <id>`) and underlying Developer API (`https://platform.plaud.ai/developer/api`), not the documented MCP tools.
  * **Plaud CLI** (`@plaud-ai/cli`, Node.js >= 20):
    * Commands: `plaud files [--page N --page-size 10..100]`, `plaud recent [--days N]`, `plaud file <id>`, `plaud audio <id>` (returns 24-hour download URL), `plaud transcript <id>`, `plaud summary <id>`.
    * Metadata fields: `id`, `name`, `created_at` (ISO 8601), `duration`, plus `start_at`, `serial_number`, `audio` (bool), `transcript` (bool), `summary` (bool) on `plaud file <id>`.
    * Config/Env: `PLAUD_API_BASE` (default `https://platform.plaud.ai/developer/api`), `PLAUD_CLIENT_ID` / `PLAUD_CLI_CLIENT_ID`, `PLAUD_CLIENT_SECRET`, `PLAUD_AUTH_URL`, `PLAUD_TOKEN_URL`, `PLAUD_REFRESH_URL`; tokens stored in `~/.plaud/tokens.json`.
    * Exit codes: `0` success, `1` invalid args, `2` auth failed, `3` network error, `4` timeout.
  * **Caveats:** Requires Plaud Cloud Sync enabled; Team workspace files are not exposed yet.
* **Plaud Embedded SDK (Stub / Partner-Gated):**
  * Native iOS (`PlaudDeviceBasicSDK`, arm64 physical devices only) and Android (`plaud-sdk.aar`) SDKs export `.mp3`, `.wav`, `.pcm`, or `.opus`.
  * Auth flow: `client_id` + `secret_key` -> Partner Token (`/api-reference/authentication-api/get-partner-token`) -> Per-user Token (`/api-reference/authentication-api/get-user-token`).
  * Requires Plaud Developer Platform B2B onboarding and binds exclusively to one app at a time. Should be stubbed/documented only until partner credentials are approved.

---

### 2. Omi (`Omi Pendant`, `Omi Glass Dev Kit`, `DevKits`)

* **Sources verified:**
  * Main repo (MIT): https://github.com/BasedHardware/omi
  * Docs index: https://docs.omi.me/llms.txt
  * BLE GATT Protocol Spec: https://github.com/BasedHardware/omi/blob/main/sdks/device/PROTOCOL.md
  * Developer OpenAPI Spec: https://docs.omi.me/api-reference/openapi.json
  * Integration Webhooks Docs: https://docs.omi.me/doc/developer/apps/Integrations.md
  * Audio Streaming Docs: https://docs.omi.me/doc/developer/apps/AudioStreaming.md
  * MCP Tools Docs: https://docs.omi.me/doc/developer/mcp/tools.md
* **Developer REST API & MCP:**
  * Base URL: `https://api.omi.me` (REST under `/v1/dev/...`, MCP at `https://api.omi.me/v1/mcp`).
  * Auth: `Authorization: Bearer <omi_developer_api_key>` (`omi_dev_...` / `omi_mcp_...`).
  * Verified endpoints:
    * `GET /v1/dev/user/conversations` & `GET /v1/dev/user/conversations/{conversation_id}`
    * `GET /v1/dev/user/conversations/search`
    * `GET /v1/dev/user/memories` & `GET /v1/dev/user/memories/{memory_id}`
    * `GET /v1/dev/user/daily-summaries` & `GET /v1/dev/user/daily-summaries/{summary_id}`
    * `GET /v1/dev/user/action-items`
* **Webhooks (Server-Side Push):**
  * **Memory / Conversation Creation:** `POST /your-endpoint?uid=<user_id>`
    * JSON payload: `{ id, created_at, started_at, finished_at, transcript_segments: [{ text, speaker, speakerId, speaker_name, is_user, start, end }], structured: { title, overview, emoji, category, action_items: [{ description, completed }], events }, discarded, folder_id, folder_name }`.
  * **Real-Time Transcript:** `POST /your-endpoint?uid=<user_id>&session_id=<id>` with incremental transcript segment objects (live-listen sessions only).
  * **Audio Bytes:** `POST /your-endpoint?uid=<user_id>&sample_rate=16000` with raw PCM16 binary body (`application/octet-stream`, live-listen sessions only).
  * **Day Summary:** `POST` with daily summary payload.
  * *Security note:* Omi's standard webhook `uid` query parameter is not a strong auth secret; `openmimi` webhook endpoints should require a per-workspace/per-adapter shared webhook token (query param or header) before accepting payloads.
* **Direct BLE GATT (Zero Cloud, MIT Protocol Reference):**
  * GATT UUIDs:
    * Omi Audio Service: `19b10000-e8f2-537e-4f6c-d104768a1214`
    * Audio Data Stream (Notify): `19b10001-e8f2-537e-4f6c-d104768a1214`
    * Audio Codec (Read): `19b10002-e8f2-537e-4f6c-d104768a1214`
    * Battery Service / Level: `0000180f-0000-1000-8000-00805f9b34fb` / `00002a19-0000-1000-8000-00805f9b34fb`
    * Settings Service (CV1): `19b10010-e8f2-537e-4f6c-d104768a1214` (LED dim `19b10011`, mic gain `19b10012`, charging `19b10013`, capture mute `19b10015`)
  * Codec IDs (first byte of `19b10002`):
    * `0`: PCM 16-bit
    * `1`: PCM 8-bit
    * `20` (`0x14`): Opus 160-sample PDM frames (10 ms @ 100 fps) — DevKit
    * `21` (`0x15`): Opus FS320 320-sample PDM frames (20 ms @ 50 fps) — Omi CV1
  * Packet framing on `19b10001`: `[3-byte header][codec payload...]` — strip the first 3 bytes before Opus/PCM decode.
  * Output PCM contract: 16-bit signed little-endian mono @ 16,000 Hz.

---

### 3. Pocket / HeyPocket (`PKT01`)

* **Sources verified:**
  * Docs index: https://docs.heypocketai.com/llms.txt
  * Public API docs: https://docs.heypocketai.com/docs/api
  * Recordings endpoints: `/docs/api/recordings/list-recordings`, `get-recording-details`, `get-audio-download-url`
  * Webhooks docs: https://docs.heypocketai.com/docs/api/webhooks
  * MCP docs: https://docs.heypocketai.com/docs/mcp
  * Direct hardware CLI (MIT): https://github.com/shahcolate/pocket-libre
  * Community API clients: https://github.com/yannelli/pocket-laravel, https://github.com/tmustier/heypocket-reader
* **Public REST API & MCP:**
  * **Discrepancy / Clarification vs. Epic:** `https://public.heypocketai.com` root returns `404`; the REST API base URL is `https://public.heypocketai.com/api/v1`, and the MCP server URL is `https://public.heypocketai.com/mcp` (supports OAuth or static API key).
  * Auth: `Authorization: Bearer pk_xxx` (user-generated in Settings -> Developer -> API keys).
  * Verified endpoints:
    * `GET /api/v1/public/recordings` — query: `start_date` (YYYY-MM-DD UTC), `end_date`, `tag_ids`, `page` (default 1), `limit` (default 20, max 100). Returns `{ data: Recording[], pagination }`.
    * `GET /api/v1/public/recordings/{id}` — query: `include_transcript=true`, `include_summarizations=true`, `summarization_id`. Returns `{ success, data }` including `title`, `duration`, `language`, `recording_at`, `created_at`, `speakers`, `transcript`, `summarizations`, `tags`.
    * `GET /api/v1/public/recordings/{id}/audio-url` — query: `expires_in` (60..86400s, default 3600). Returns pre-signed S3 audio download URL.
* **Webhooks:**
  * `POST` `application/json`, `User-Agent: HeyPocket-Webhook/1.0`, 30s timeout, at-most-once delivery (no retries).
  * Signature verification:
    * Headers: `X-HeyPocket-Signature` (hex HMAC-SHA256) and `X-HeyPocket-Timestamp` (Unix ms).
    * Formula: `HMAC-SHA256(secret, "${timestamp}.${rawBody}")` using constant-time comparison on raw body bytes.
  * Events: `transcription.completed`, `summary.completed`, `summary.regenerated`, `summary.updated`, `mind_map.completed`, `action_items.regenerated`, `speakers.labeled`, `transcript.edited`, `recording.created`, `recording.deleted`, `recording.merged`, `translation.completed`.
  * Payload contains `event`, `timestamp`, `user`, optional `organization`, `recording` (`id`, `title`, `duration`, `language`, `recordingAt`, `createdAt`), `transcript` (`[{ speaker, speakerName?, text, start, end }]`), `speakers`, and `summarizations` (`v2.summary.markdown`, `v2.summary.bulletPoints`, `v2.actionItems.actionItems`).
* **Direct BLE + Wi-Fi AP (Unofficial, MIT reference `pocket-libre`):**
  * Pulls unencrypted 16 kHz mono MP3 files directly from `PKT01` over BLE (tens of KB/s) or hidden Wi-Fi AP (~1 MB/s, WiFi firmware V9) on firmware 1.7 / 1.8 using the account's 16-character `APP&SK&` session key.
  * Must be clearly labeled **unofficial**.

---

## Tier 2 — Open Hardware & Local-First Recorders

### 4. Seeed Studio reSpeaker Clip

* **Sources verified:**
  * Main repo (Apache-2.0): https://github.com/Seeed-Studio/reSpeaker_Clip
  * Protocol docs: https://seeed-studio.github.io/reSpeaker_Clip/protocol/
* **Transports & Protocol:**
  * BLE 5.3, Wi-Fi 6 (UDP bulk sync), USB Serial (JSON AT protocol), and USB Mass Storage (mounts as drive). Transport preference: `UDP > BLE`.
  * **BLE GATT Service UUID:** `6E400001-B5A3-F393-E0A9-E50E24DCCA9E`
    * Command Receive (Write): client sends AT commands (`AT+XX`, `AT+XX=<value>`, `AT+XX?`). Recording control (`AT+REC`) is BLE-only.
    * Response Send (Notify): JSON responses `{"ok": true, "data": ...}` or `{"ok": false, "msg": "..."}` (always `msg`, never `error`).
    * File Data (Notify): binary file transfer packets.
    * Audio Visualization (Notify): `6E400005-B5A3-F393-E0A9-E50E24DCCA9E`.
  * **Audio Format:** Raw length-prefixed 16 kHz mono Opus frames: `[2-byte little-endian uint16 length][opus frame bytes]` repeated.
  * **Zero Cloud:** Device only records audio; `openmimi` can ingest the raw Opus stream (wrapped into Ogg Opus or decoded to WAV/PCM) and run `openmimi`'s own transcription + summarization pipeline.

### 5. Nothing Ear (note) *(Transcript / Summary Ingest Only)*

* **Sources verified:**
  * Official community announcement: https://nothing.community/d/65479-introducing-the-all-new-ear-note
  * Official X confirmation (Carl Pei): Essential MCP gives AI tools access to recordings/notes.
* **Capabilities & Caveats:**
  * Charging case (512 MB, ~53h) and earbuds sync to Nothing's **Essential** app (Android, iOS, Mac, Web), which exposes an MCP server for searchable transcripts, summaries, and tasks.
  * Requires paid Essential Pro ($69.99/yr) or Unlimited ($149.99/yr; Year 1 included at launch).
  * **Transcript/summary only** — no raw audio download API and no direct BLE/USB dump.
  * **Unverified / Not Yet Publicly Documented:** Nothing has not published a public static MCP endpoint URL, OAuth client metadata, or fixed tool schema outside the Essential app's setup flow. The `openmimi` adapter should implement a generic JSON-RPC MCP client configured with the user's Essential MCP endpoint URL + Bearer token and configurable/auto-discovered tool names (listing recordings/notes, reading transcript/summary/tasks) rather than assuming undocumented hardcoded tool names.

### 6. OneMira C1 *(Local-First Desktop MCP / CLI & OKF Markdown)*

* **Sources verified:**
  * Official MCP & CLI repo (MIT): https://github.com/onemira-space/onemira-mcp
  * Docs: https://onemira.com/docs/mcp-integration
* **Capabilities & Protocol:**
  * Companion desktop app (macOS 12+ / Windows 10/11) runs local ASR + Speaker ID across 99 languages and writes **OKF Markdown (`.md`)** with YAML frontmatter + backlinks and optional **`.wav`** audio files locally.
  * Local MCP server command: `mira mcp serve` (stdio JSON-RPC).
  * Verified MCP tool names:
    * `mira_search` — full-text and semantic search across transcripts and OKF Wiki pages
    * `mira_sessions` — list/filter recent recorded meetings and active live sessions
    * `mira_session_read` — read structured session metadata, summary, decisions, action items
    * `mira_segments` — retrieve speaker-labeled transcript segments and timestamps
    * `mira_wiki_search`, `mira_wiki_read`, `mira_wiki_create`, `mira_wiki_update`
    * `mira_speaker_read`, `mira_speaker_update`
  * Supports both **MCP pull** (via local bridge/stdio or HTTP MCP proxy) and **local OKF Markdown + optional `.wav` file parsing** directly into `openmimi`.

---

## Tier 3 — Experimental (Unofficial Reverse-Engineered USB)

### 7. HiDock (`H1`, `H1E`, `P1`, `P1 Mini`, `H1 Lite`)

* **Sources verified:**
  * Jensen protocol & Electron app (MIT): https://github.com/sgeraldes/hidock-next-2 (`packages/jensen-protocol`, `docs/devices/protocol.md`)
  * Rust `rusb` app: https://github.com/nilesh/fieldnote
  * Android USB Host sync: https://github.com/mavliev/hidock-android-sync
* **Protocol & Caveats:**
  * Local USB `Jensen` protocol (WebUSB-compatible transport interface in `@hidock/jensen-protocol`, MIT).
  * Pulls `.hda` audio files directly over USB (stored MP3/audio transcoded via `ffmpeg` or ingested as audio).
  * **Unofficial / Experimental:** Command maps vary across firmware versions (e.g., H1E 6.2.5/6.3.0 vs. P1 1.2.26/1.4.x), requires serialized single-owner command queue and exclusive USB interface lock. Must be strictly gated behind an `experimental` / `unofficial` flag and never run unguarded probing commands.

---

## Out of Scope / Blocked Hardware (Explicitly Excluded)

Per the epic, the following devices must **not** be implemented:
* **Anker Soundcore Work & Soundcore Liberty 5 Pro Max** (hardware-encrypted storage, USB blocked, no public API/SDK/MCP)
* **Nothing Ear (3) / Ear (3a)** (uses Nothing X app, not Essential; no MCP/API)
* **Notta Memo Pro & Mobvoi TicNote** (cloud-managed encryption keys, no public API)
* **Limitless Pendant & Bee** (acquired by Meta / Amazon; discontinued or deletes raw audio immediately)
