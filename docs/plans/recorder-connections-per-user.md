# Per-user recorder connections

Follow-up to [PR #12](https://github.com/rafazafar/openmimi/pull/12) at `38bd485`. A signed-in person can add several accounts or devices, choose a destination, verify access, rotate credentials and disconnect from **Recorders**. Existing operator profiles keep their IDs and imports. **Before merging into an auto-deployed branch, provision the encryption key and apply the additive migration to each existing target.** See [rollout](#rollout-and-recovery).

[Schema](#migration-0020) · [Encryption](#secrets-and-rotation) · [Validation](#ownership-resolution-and-validation) · [API](#authenticated-api) · [Webhooks](#per-connection-webhooks) · [Bridge](#bridge-authentication) · [UI](#react-flows) · [Tests](#verification-plan) · [Rollout](#rollout-and-recovery)

## Architecture and delivery order

1. Add migration 0020, shared request/response types and Worker crypto. Prove the upgrade on populated 0019 and test that secret-free paths work without a key.
2. Separate env parsing, D1 persistence, input validation and source resolution. Add management routes and move existing handlers and Workflow reads to the same owner-aware resolver. Keep the current ingestion and deduplication contract.
3. Add individual callbacks and tightly scoped bridge authentication. Test through the actual Hono entry point, including existing callback and cookie clients.
4. Ship provider forms, management, promo invalidation, bilingual guidance and the operator runbook together. Keep the Node bridge independently buildable.

For a new connection, use its ID as `Source.id` wherever the recorder code writes `source_id`. One connection can combine pull and push for the same account. Editing it preserves import identity. A different vendor account needs a fresh connection. Disconnecting and reconnecting starts a fresh deduplication scope and can import copies. Keep `RECORDER_SOURCES` (JSON array) and `RECORDER_CREDENTIALS` (JSON object keyed by source ID) as the deprecated, read-only admin fallback. These existing Worker secrets remain usable without a D1 encryption key. Never automatically copy, rename or claim them based on label, email, provider or vendor UID.

## Migration 0020

Use the following schema in `migrations/0020_recorder_connections.sql`. Times are Unix milliseconds. JSON arrays contain strings, `tools` is an Essential mapping, and booleans are 0/1. The Worker enforces the contents and cross-field rules below.

```sql
CREATE TABLE recorder_connections (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 67 AND substr(id,1,3) = 'rc_'),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
  provider TEXT NOT NULL CHECK (provider IN
    ('plaud','omi','pocket','clip','essential','onemira','hidock')),
  paths TEXT NOT NULL CHECK (json_valid(paths) AND json_type(paths) = 'array'
    AND json_array_length(paths) > 0),
  uid TEXT,
  folder_id TEXT,
  organization TEXT,
  audio_hosts TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(audio_hosts) AND json_type(audio_hosts) = 'array'),
  model TEXT,
  firmware TEXT,
  endpoint TEXT,
  tools TEXT CHECK (tools IS NULL OR (json_valid(tools) AND json_type(tools) = 'object')),
  local INTEGER NOT NULL DEFAULT 0 CHECK (local IN (0,1)),
  unofficial INTEGER NOT NULL DEFAULT 0 CHECK (unofficial IN (0,1)),
  experimental INTEGER NOT NULL DEFAULT 0 CHECK (experimental IN (0,1)),
  credentials_ciphertext TEXT,
  credentials_iv TEXT,
  credentials_key_id TEXT,
  webhook_id TEXT UNIQUE CHECK (webhook_id IS NULL OR
    (length(webhook_id) = 67 AND substr(webhook_id,1,3) = 'wh_')),
  webhook_secret_ciphertext TEXT,
  webhook_secret_iv TEXT,
  webhook_secret_key_id TEXT,
  previous_webhook_secret_ciphertext TEXT,
  previous_webhook_secret_iv TEXT,
  previous_webhook_secret_key_id TEXT,
  rotated_at INTEGER,
  bridge_token_hash TEXT CHECK (bridge_token_hash IS NULL OR
    (length(bridge_token_hash) = 64 AND bridge_token_hash NOT GLOB '*[^0-9a-f]*')),
  bridge_token_created_at INTEGER,
  status TEXT NOT NULL DEFAULT 'untested'
    CHECK (status IN ('untested','ready','error')),
  last_sync_at INTEGER,
  last_error TEXT CHECK (last_error IS NULL OR last_error IN
    ('reconnect','unsupported','unavailable','destination','encryption')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  ingest_revision INTEGER NOT NULL DEFAULT 1 CHECK (ingest_revision > 0),
  CHECK ((credentials_ciphertext IS NULL) = (credentials_iv IS NULL)
     AND (credentials_ciphertext IS NULL) = (credentials_key_id IS NULL)),
  CHECK ((webhook_id IS NULL) = (webhook_secret_ciphertext IS NULL)
     AND (webhook_id IS NULL) = (webhook_secret_iv IS NULL)
     AND (webhook_id IS NULL) = (webhook_secret_key_id IS NULL)),
  CHECK (webhook_id IS NULL OR (provider IN ('omi','pocket') AND uid IS NOT NULL)),
  CHECK ((rotated_at IS NULL) = (previous_webhook_secret_ciphertext IS NULL)
     AND (rotated_at IS NULL) = (previous_webhook_secret_iv IS NULL)
     AND (rotated_at IS NULL) = (previous_webhook_secret_key_id IS NULL)
     AND (rotated_at IS NULL OR webhook_id IS NOT NULL)),
  CHECK ((bridge_token_hash IS NULL) = (bridge_token_created_at IS NULL))
);
CREATE INDEX recorder_connections_owner
  ON recorder_connections(user_id, created_at DESC, id);
CREATE INDEX recorder_connections_rotation
  ON recorder_connections(rotated_at) WHERE rotated_at IS NOT NULL;
```

- Generate IDs server-side with 32 independent random bytes in lowercase hex after `rc_` or `wh_`. Validate the full format on lookup. The 67-character values fit the bridge's word/hyphen grammar and D1 TEXT. Env IDs in `config.ts` have a hard maximum of 64, including disabled profiles. This keeps both namespaces disjoint even after future env changes. Use the primary key and global unique webhook index as race guards, retry a generated collision with fresh randomness and reseal under the final ID. Lookup by webhook ID also checks provider. Bridge auth uses the primary key, so a hash index is unnecessary.
- Reference `users` from 0003 following the cascade pattern in 0016. Allow multiple connections per provider. Keep `folder_id` as a validated reference without an FK. `worker/library.ts` deletes folders and moves meetings. A stale destination must block additional imports until repaired, never silently redirect them to Unassigned or prevent folder deletion.
- Only create this table and its indexes. Leave migrations 0001–0019 unchanged. No backfill, table rebuild, foreign key toggle, explicit transaction, env reads or R2 operations in SQL. Existing rows need no matching connection. D1's migration ledger handles one-time application.

| 0019 object | Compatibility and lifetime |
| --- | --- |
| `recorder_items` | Retain `(user_id,provider,source_id,kind,external_id)`, the hashed ID, claims, meeting FK, cancellation and tombstone triggers. Disconnect leaves imported meetings, audio, committed items and tombstones intact. |
| `recorder_checkpoints` | Keep the owner/source/filter key. Remove only this connection's cursors on disconnect. Continue to advance only with a successful sync page. |
| `recorder_jobs` | Keep receipt and sync-lock indexes, owner checks, job IDs and seven-day retention. Existing queued env jobs still resolve. Never store credentials in commands, results or Workflow parameters. |
| `recorder_sessions` | `recorder_active` uniquely indexes **source_id alone** for open captures. Global IDs allow concurrent users with the same device label. Also constrain expiration in `live.arm` by `user_id`. |
| `recorder_chunks` | Still keyed by capture/sequence with delivery deduplication. Use `live.discard` to delete staged objects before cascading session deletion. |
| `recorder_attachments` | Still keyed by meeting and authorized via the matching item, owner, source and claim. Preserve lease cleanup of incomplete attachments and reservations. Never cascade from a connection to a meeting. |

**Schema rehearsal.** The SQL above was applied in disposable local Miniflare D1 databases after 0001–0019, both empty and populated with users, a folder, a calendar, a meeting and rows in all six recorder tables. Existing rows and schema objects matched before and after, `PRAGMA foreign_key_check` was empty, a partial credential envelope failed and deleting a disposable owner cascaded. Repeat against the migration file in CI and on staging before release.

## Secrets and rotation

Add `worker/recorders/crypto.ts` using Workers WebCrypto. Reuse the byte encoding conventions in `worker/calendar.ts`, with the application keyring in `worker/encryption.ts`.

| Value | Exact representation |
| --- | --- |
| `ENCRYPTION_KEY` | Comma-separated `k2:<base64>,k1:<base64>`. Trim around entries. Require unique case-sensitive IDs matching `^[A-Za-z0-9_-]{1,32}$`, one colon, canonical padded standard base64 decoding to exactly 32 bytes, and no empty entries. Reject the whole malformed ring. Import non-extractable HKDF roots. Derive non-extractable AES-256-GCM keys with HKDF-SHA-256, an empty salt and UTF-8 info `JSON.stringify(["openmimi.encryption.v1","recorder",purpose,keyId])`. First entry writes, exact stored ID reads. |
| Envelopes | Each of the three column triples stores standard base64 of WebCrypto ciphertext with appended 128-bit tag, standard base64 of a fresh random 12-byte IV, and the key ID. Use AES-256-GCM with `tagLength: 128`. Never reuse an IV across fields or writes. Write all three NULL for absent data. |
| Plaintext and AAD | UTF-8 JSON of the validated credential object, or UTF-8 text of one webhook secret. Set `additionalData` to UTF-8 of `JSON.stringify(["openmimi.recorder.v1",userId,id,provider,purpose,keyId])`. Purpose is exactly `credentials`, `webhook_secret` or `previous_webhook_secret`. Decode UTF-8 strictly and validate after decryption. |
| Generated proofs | Independent 32-byte `crypto.getRandomValues` draws, unpadded base64url for webhook secret and `omb_` plus unpadded base64url for bridge token. Persist only lowercase hex SHA-256 of UTF-8 bytes of the **entire token**. `store.digest` JSON-encodes its argument, so use a separate raw-byte helper. Compare fixed-size digests with Workers `timingSafeEqual` as in `passwordMatches`. |

Read secrets only for the operation that needs them. List, local import, bridge issue/verify/revoke, disconnect and explicit removal of entire envelopes work without decrypting. A mixed local/cloud source still accepts local imports without a key. Keep `missingSettings()` unchanged. A missing or malformed ring on secret use returns 503 `encryption_unavailable` with “Set ENCRYPTION_KEY on the Worker to use recorder secrets.” Unknown key IDs, corrupt envelopes, wrong keys or failed authentication return 503 `decryption_failed` with “Recorder secrets could not be opened. Check the Worker keyring.” Never try another account, env credential or plaintext fallback. Protect the keyring independently of D1. Encryption protects a database copy, while a compromised Worker can read active secrets. No partial write on failure.

- Encrypt new or changed secrets with the first key. For webhook rotation decrypt current and **reseal** under the previous purpose, then seal the new secret independently. Discard any older predecessor. Accept the immediate predecessor only for `0 <= now - rotated_at <= 300000`. Enforce this at verification regardless of cleanup. Daily `sync.cleanup` clears expired previous triples and `rotated_at` together where `rotated_at < now - 300000`.
- For master key rotation, first distribute the new key after the active key to every consumer. Once all readers accept both, move the new key to the front for writes. Add a bounded maintenance pass to the daily sweep to select up to 25 rows with any non-null key ID different from the active ID. Rewrap those fields with fresh IVs and unchanged purposes, guarding the write with owner, ID, revision and old envelope values. Skip concurrent changes, isolate failures per row and report counts only. Skip rewrapping if the ring is unavailable. Never advance webhook grace, rotate user proofs or change sync status during rewrap. Check counts grouped by all three key ID columns, including idle sources, before retiring an old key. Retain recovery keys separately for the backup and rollback period.
- Use explicit response field lists and `Cache-Control: private, no-store` on catalog and management responses. Return no credential values, key IDs, IVs, ciphertexts, hashes, raw exceptions, authorization headers or vendor response bodies. Keep secrets out of logs, events, R2 staging, client persistence and URLs. Return a newly generated proof exactly once after its write succeeds. Loss of the response requires rotation.

## Ownership, resolution and validation

Keep `worker/recorders/config.ts` for env parsing, shared capability calculation, `cloud` and `principal`. Move D1 reads, writes and summary projection into `worker/recorders/connections.ts`. Add `validation.ts` for narrowing `unknown` and a shared `shared/recorders/connections.ts` for public types and path rules. Keep the secret-bearing Worker `Source` internal.

- Browser management and recorder operations use `c.var.user` from `whoIs` in `worker/index.ts`. Require the existing `X-Requested-With` guard on every mutation. Bind `WHERE id=? AND user_id=?` for every management read and write, even for admins. Reject owner, source ID, status, secret metadata and generated proof fields in request bodies. Unknown and foreign IDs produce identical 404 responses. Return 403 for a caller's own env profile on a management action.
- With Access, use the persisted user UUID for the verified email or service identity. Preserve `usesAccess` behavior. Either `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` switches off `APP_PASSWORD`, and verification requires both settings. In password mode the signed cookie maps to `users.id='everyone'`. Every password holder can use, change, rotate and delete these shared connections. Store that ID even though `ownerOf(user)` is NULL for shared meetings and folders. Do not require `user.personal` as calendars do. On every background, hook and token resolution apply the env parser's mode check as well. Reject `everyone` under Access and personal rows in password mode. Require an existing owner and build the non-admin `principal` from D1. Switching modes never reassigns rows.
- For a non-null user-managed destination require a row in `reach(DB,user).rows`, `row.ownerId === ownerOf(user)` **and** `folderLevel(reachResult,id) === 2`. An edit grant alone does not prove ownership. Validate on create, merged edits, Test and before ingestion, including Workflow execution, local reservations, attachments, parts and finish. Repeat after R2 completion alongside `openClaim`. Missing, transferred or inaccessible targets fail 403. Allow repairing the destination, revocation and disconnect. Preserve level-2 behavior for existing env sources. Keep `accessible`, `insertMeeting`, project inheritance and workspace visibility checks.
- Retain the synchronous env parser's duplicate ID/proof, disabled, ownership, opt-in and path filtering. Name its lookup `envSource` and update the synchronous test callers in `test/recorders/security.test.ts`. Add async `resolveSource(env,id,userId,need)` where `need` is metadata or cloud credentials. Dispatch by ID namespace, require owner and verify provider for jobs. A missing DB ID never falls through. Use separate lookups for webhook and bridge proof. Build env summaries from the current limited `describe` projection. Preserve existing invalid-env 503 behavior on env resolution. On a malformed fallback, show a localized server-configuration warning, list valid DB rows with `envError: true` and suppress the promo until a complete response succeeds. DB failures must surface.
- For DB mutations use a single insert or guarded update, incrementing `revision` and stamping `updated_at`. Compare the revision read before asynchronous encryption with the row being written. Return 409 on a lost race, discard generated secrets and reload. Write only changed columns, so an omitted secret cannot restore an envelope replaced by key maintenance. Status-only writes and key maintenance leave configuration revision unchanged. Guard test results by the tested revision. Increment `ingest_revision` only on changes to paths, import options or vendor credentials. Use that counter to guard jobs and their status writes.

### Input contract

Use `bounded` from `shared/recorders/http.ts`, `parse` from `worker/recorders/body.ts` and `object` from `shared/recorders/normalize.ts` with a 64 KiB limit for management JSON. Require JSON objects, a strict allowlist at each level and literal booleans. Reject prototype keys, control characters, empty strings, duplicate paths, unknown providers/paths, mixed providers and the partner stub. Resolve paths against the static catalog before calling `descriptor` so invalid IDs return 400. Store selected paths in catalog order.

| Field | Create and edit semantics |
| --- | --- |
| `label`, `provider`, `paths` | Required on create. Trim label to 1–100 characters. Provider is immutable. Replace the full nonempty path array when supplied. |
| `options` | Optional object. Fields are `uid`, `folderId`, `organization`, `audioHosts`, `model`, `firmware`, `endpoint`, `tools`, `local`, `unofficial`, `experimental`. Map camelCase to the SQL columns. Default strings and tools to NULL, hosts to `[]`, flags to false. Merge by field. Explicit null clears optional strings or tools. Replace arrays and tool mappings as units. Limit UID and organization to 256, folder ID to 80, model/firmware to 40 and endpoint to 2048 characters. |
| `credentials` | Only the provider's exact key from the matrix below. Raw bearer value, 1–16,384 visible ASCII characters without whitespace or a Bearer prefix. Omission preserves the value. A key set to null or `credentials: null` erases it. Reject empty input and masked placeholders. Never accept a vendor key on a local-only selection. |
| PATCH | Accept a nonempty subset of mutable fields, plus optional `revision` from the summary for stale-form detection. Validate the merged result. Removing a cloud path requires explicitly clearing its saved credential or retaining a path using it. Clearing a required key must also remove that path or switch it to supported local mode. For the last remaining cloud path offer Disconnect. Reject abandoned incompatible options and have the form clear them explicitly. |

Sample create and subsequent edit for the same account, with illustrative input only.

```json
{"label":"Pocket","provider":"pocket","paths":["pocket-rest","pocket-push"],"options":{"uid":"vendor-42","audioHosts":[]},"credentials":{"POCKET_API_KEY":"<api-key>"}}
```

```json
{"revision":1,"paths":["pocket-push"],"credentials":{"POCKET_API_KEY":null}}
```

### Provider rules and connection tests

Use these rules for form visibility, server validation and the shared capability projection. A path with a local runtime needs no `local` flag. For `runtime: "both"`, `local: true` permits local submissions, including alongside valid hosted credentials. Derive `cloud` from configured cloud paths and credential presence, `audio` from Pocket REST with at least one allowed host, and `bridgeEligible` from `plaud-cli`, local `plaud-mcp`, local `onemira-mcp`, `onemira-okf` or `clip-usb`. Revoke a bridge token automatically when an edit changes the permitted local paths or destination.

| Paths | Required input and checks | Test operation |
| --- | --- | --- |
| `pocket-rest` | `POCKET_API_KEY`, optional `audioHosts` | `pocket(...).list({limit:1})` on public recordings page 1. |
| `omi-rest` | `OMI_API_KEY` | `omi(...).list({kind:"conversations",limit:1})` at offset 0. |
| `pocket-push`, `omi-push` | Require vendor `uid`, optional Pocket `organization`. Worker generates both routing ID and proof. | Check binding, push path and decryptability of current proof locally. |
| `plaud-mcp`, `plaud-cli` | Hosted MCP uses `PLAUD_MCP_ACCESS_TOKEN` and fixed `PLAUD_MCP`. Local MCP uses `local:true`. CLI audio uses local vendor login. Never accept CLI credentials on the Worker. | Hosted discovery requires `list_files`, `get_file`, `get_transcript`, `get_note`. |
| `essential-mcp` | Require HTTPS `endpoint`, `ESSENTIAL_MCP_TOKEN` and `tools.list`, `tools.detail`. Optional mapping keys are `transcript`, `summary`, `tasks`, `idArg`, `cursorArg`, `itemsField`, `idField`, `transcriptField`, `summaryField`. Use `^[\w.-]{1,100}$` and forbid `__proto__`, `constructor` and `prototype` as in `essential.ts`. | Discover configured list, detail and any explicitly mapped transcript, summary and tasks tools. |
| `onemira-mcp`, `onemira-okf` | Hosted MCP requires both HTTPS `endpoint` and `ONEMIRA_MCP_TOKEN`. Local MCP uses `local:true`. OKF uses selected files. | Hosted discovery requires `mira_sessions` and `mira_segments`. Accept `mira_session_read` or existing `mira_sessions` show fallback. |
| `clip-usb`, `omi-gatt` | No credentials. Use local file or Bluetooth controls. | Config only. |
| `pocket-libre` | Require `unofficial:true`, PKT01 and `pocketFirmware` (1.7 or 1.8 series). Device key file stays local. | Config and firmware only. |
| `hidock-jensen` | Require both opt-ins and nonempty `jensenFilters`. H1E 6.2.5 or 6.3.0, P1 1.2.26 or supported 1.4.x. | Config and model/firmware only. |

- Reject irrelevant non-default options. Derive hosted MCP from a supplied credential. Require at least one of hosted or local mode when either dual-mode MCP path is selected. Only Essential and hosted OneMira accept an endpoint. Require a public HTTPS address via `shared/recorders/http.https` and `readLink`, no credentials, query, fragment, IP, custom port, local names or app origin. Accept only non-secret service URLs. Changing the endpoint while keeping hosted access requires a freshly supplied token so a saved bearer cannot be forwarded to another server. Recheck before fetch. Keep manual redirect rejection, bounded bodies and timeouts. Send only the vendor bearer to that endpoint. Never forward app headers. For Pocket accept up to 16 distinct exact lowercase public DNS hostnames (max 253 characters each), no URLs, wildcards or suffix matches. Keep `media.download` host checks on refresh and unauthenticated media GETs.
- Test reuses `cloud` for REST. For MCP expose a probe using `mcp(mcpHttp(...),allowed).has` with the same tool definitions as the adapters. Initialize once, send the initialized notification and use the existing bounded, read-only discovery checks. Never call a tool, read details, download audio, open hardware or enqueue a job. Combine request cancellation and a 10-second budget, always close adapters/transports in `finally` and bound MCP session DELETE too. An empty valid REST page passes. Discard all returned data. Validate every selected path and make the remote probe only when hosted. Report configuration-only success clearly.

## Authenticated API

Add management handlers in `worker/recorders/management.ts` under the existing `recorders` router with `recorderError`. Use `worker/http.ts` and the JSON error convention in `worker/index.ts`. POST actions with no parameters take `{}`, DELETE has no body.

| Method and path | Body and success |
| --- | --- |
| `GET /api/recorders` | 200 `{sources: Summary[], adapters: RecorderDescriptor[], checkpoints: {source,updatedAt,more}[], envError?:true}`. Keep the existing `sources` property, numeric 0/1 `more` and catalog order. |
| `POST /api/recorders/connections` | Create object above. 201 `{connection: Summary, webhookUrl?, webhookSecret?}`. Generate both webhook values only for push. |
| `PATCH /api/recorders/connections/:id` | Edit object above. 200 same shape as create. Enabling push for the first time or reenabling issues fresh URL and proof. Keeping push preserves both without returning the secret. Removing push clears ID, both triples and rotation time immediately. A corrected push UID or organization issues a fresh binding and invalidates the old one without grace. Clear the old push options when disabling push. |
| `POST /api/recorders/connections/:id/test` | 200 `{ok:true, checked:"vendor" \| "configuration", connection: Summary}`. Failures use the error contract below. |
| `POST /api/recorders/connections/:id/rotate-webhook` | Require push. 200 `{webhookUrl,webhookSecret,rotatedAt,previousValidUntil}`. URL stays stable. Deadline is rotation time plus 300,000 ms. |
| `POST /api/recorders/connections/:id/bridge-token` | Require bridge eligibility. Issue or replace atomically. 200 `{bridgeToken,bridgeTokenCreatedAt}`. Old token stops working immediately. |
| `DELETE /api/recorders/connections/:id/bridge-token` | Clear hash and timestamp. Idempotent 204 for an owned connection. |
| `DELETE /api/recorders/connections/:id` | Disconnect, 204. A repeated delete returns 404. |

**Summary.** Keep `id, provider, paths, folderId?, model?, firmware?, audio, cloud` for `RecorderPanel`. Add `managedBy: "user" | "env"`, `label`, `status`, `lastSyncAt`, `lastError`. For user rows include `revision, createdAt, updatedAt, options, hasCredentials, hasWebhookSecret, webhookUrl, rotatedAt, bridgeEligible, hasBridgeToken, bridgeTokenCreatedAt`. Options use the input shape with normalized defaults. Use booleans for presence, nullable timestamps, URL and safe error codes. Select presence with SQL `IS NOT NULL`, without materializing envelopes. Each provider has at most one hosted credential. For env rows use ID as label, `status:"managed"`, null history and omit user-only fields, including UID, hosts, endpoint, tools, webhook URL and proof flags.

Query by user in index order, append matching active env profiles in config order, including profiles with zero enabled paths. Filter checkpoints to returned IDs. Recompute adapter availability and Pocket audio over this union. A disabled descriptor can be configured unless it is a stub. Do not conflate presence of a configured path with a successful Test. Set `webhookUrl` to the canonical base callback URL without a query or event suffix. Include it in the summary while push is enabled. The top-level URL and secret pair is returned only on issuance. Build absolute URLs from the validated public HTTPS `APP_URL` origin or the HTTPS request origin when unset. Allow localhost for development with a notice that vendor callbacks need public HTTPS. Never use a client-provided callback base.

**Failures.** Keep `{error:string}` for existing clients. Add an optional stable `code` for new recorder errors via a typed `HTTPException` subclass passed through `recorderError` and serialized in `failed`. Keep fixed messages, sanitize transport/parser failures, and expose no user-supplied values. Preserve existing middleware messages and status codes.

| HTTP | Conditions and new codes |
| --- | --- |
| 400 / 413 | Missing X-Requested-With remains 400. `invalid_connection`, `invalid_path`, `missing_credential`, `invalid_endpoint`, `opt_in_required` for invalid input. `payload_too_large` for exceeded bounds. |
| 401 / 403 / 404 | 401 for missing session, `invalid_webhook` or `invalid_bridge_token`. 403 `destination_forbidden`, `env_managed` or `bridge_scope`. 404 `connection_not_found` for missing or unowned management targets. |
| 409 / 429 | `stale_connection`, `push_disabled`, `bridge_disabled`, or existing claim, capture and sync conflicts. Use `RECORDER_LIMIT` with distinct test/user, bridge/source/IP and hook/source/IP keys. Return 429 `rate_limited` with no vendor call on denial. |
| 502 / 503 | Vendor 401/403 becomes 502 `reconnect`, incompatible discovery/response becomes 502 `unsupported`, other upstream failures/timeouts become 502 `unavailable`. A vendor rejection must never trigger the browser's 401 sign-out. Use 503 for the crypto failures above or unavailable Worker configuration. |

### Existing imports and background work

- Await the resolver in `routes.ts` for list, pull, sync, import, part, finish and both live routes. Require cloud credentials only for hosted operations. Preserve query/selection constraints and existing ingest result codes. Keep `GET /api/recorders/jobs/:id` owner-scoped and strip inaccessible meeting IDs. Update `worker/recorders/sync.ts` (`runJob`) to re-resolve by job owner, source, provider and operation on each attempt. Stage normalized events only. Keep Workflow payload `{id}`.
- Include `ingestRevision` in DB job input. Compare it with `ingest_revision` at enqueue, on each execution and before committing work after vendor I/O. Fail superseded jobs with `code:"configuration_changed"` and no cursor advance. Permit legacy env commands without this field. Label edits, rewrapping and proof rotation leave active work valid. On removing Omi push or rebinding its UID, expire and discard open captures for that owner/source to prevent mixing sessions.
- Initially `untested`, reset on changes to paths, credentials or import options. Test success sets `ready` and clears errors. Successful pull, sync, event or live job sets `ready`, clears errors and records `last_sync_at`. Test, list and local actions never advance this timestamp. A terminal test/job failure records `error` and one allowlisted `last_error`, preserving the last success. Map crypto failures to `encryption` and folder failures to `destination`. In `SyncRecorders.run` classify vendor 401 and 403 as reconnect, distinguish destination and crypto errors before the generic catch, and report transient failures only after retry exhaustion. Guard failure updates by queued/running state so they cannot overwrite a terminal disconnect. Never mark an account broken for a bad public proof. Keep the checkpoint statement immediately after the job update because it depends on SQLite `changes()`. Append status writes after it, guarded by owner, ingestion revision and the matching terminal job state. Apply the same failure bookkeeping to the existing 24-hour job timeout in `cleanup`.
- Disconnect in a single D1 batch scoped by owner and connection. Delete the connection and its checkpoints, fail queued/running jobs with `input=NULL` and `{"code":"disconnected","retryable":false}`, expire active/sealed captures and collect their IDs for `discard`. Delete corresponding event staging objects after commit. Use `DELETE … RETURNING id` to detect a losing delete, and `UPDATE … RETURNING id` for affected jobs and captures. For jobs, also return `operation` to identify event snapshots. Stop new dispatch/reservations against deleted IDs with `EXISTS` checks in the job, session and item insert statements. Recheck ownership/path before each item and on claim renewal. No new part or finish request passes after disconnect. Explain that an already committed import or already started transcription can finish. Leave abandoned uploads to existing 24-hour lease cleanup and orphaned R2 staging to the daily sweep. Do not delete imported meetings or their files.

## Per-connection webhooks

The new canonical route is `POST /api/hooks/recorders/:provider/:webhookId`. Register only explicit POST handlers in `worker/recorders/hooks.ts`, still before browser CSRF/session middleware. Resolve a DB callback by `WHERE provider=? AND webhook_id=?`, require the active push path and correct auth mode, and load its owner independently of headers and body. A routing ID alone grants no access. Rate-limit before expensive work. Use a uniform 401 for unknown IDs, provider mismatch, inactive bindings and bad proof. Never try a different row after verification fails.

| POST path | Routing |
| --- | --- |
| `/api/hooks/recorders/pocket/:webhookId` | Pocket JSON event. |
| `/api/hooks/recorders/omi/:webhookId` | Default to memory creation. Also support explicit suffixes `/memory`, `/day`, `/transcript`, `/audio` on this base. |
| `/api/hooks/recorders/:provider` | Env-only compatibility alias. Register literal Pocket and Omi handlers. Select exactly one enabled env push source for that provider before verifying proof, otherwise reject 401. Omi defaults to memory. No searching across secrets or DB users. |
| Existing PR #12 routes | Preserve `/pocket/:source` and `/omi/:source/{memory,day,transcript,audio}` under **both** `/api/hooks/recorders` and `/api/recorders/hooks`. These are the actual shipped routes. Dispatch the shared canonical shapes by disjoint ID grammar. The alternate prefix remains env-only. |

1. Use one bounded raw read. Decrypt only the current webhook proof and an eligible previous proof. Evaluate both candidate verifications when in grace, then combine results. Use the same five-minute rule for legacy `PREVIOUS_WEBHOOK_SECRET` and `ROTATED_AT`.
2. Pocket keeps `verifyPocket` with a 13-digit millisecond `X-HeyPocket-Timestamp` within ±300,000 ms and a 64-hex `X-HeyPocket-Signature`. WebCrypto verifies HMAC-SHA256 over UTF-8 timestamp, a dot and the **exact raw bytes** before parsing JSON. Enforce vendor user and configured organization via existing identity extraction.
3. Omi compares `X-OpenMimi-Webhook-Token` via `passwordMatches`. Require one matching `uid` query parameter for all DB events, including day. Preserve the env day exception only when UID is absent. Never accept proof in a URL. Keep the signed-in arm/finish flow, transcript session correlation, single optional audio session, unique `sample_rate=16000`, even PCM length and `X-Delivery-Id` deduplication.
4. Keep JSON at 4 MiB and audio at 1 MiB per delivery, content-type checks, `pocketEvent`, `omiRecording`, `liveLines`, receipt digest and staging. Return 202 for accepted work, 204 for ignored/duplicate events, 400/413 for malformed/oversized input, 409 for capture conflicts and 429 for rate limiting. Retain failed-receipt retry behavior.
5. Document Access Bypass only for the exact callbacks used within `/api/hooks/recorders/*`. Keep the general API protected. Use the canonical prefix in all new instructions. Configure an authenticated relay if the sender cannot set the Omi header, UID or Pocket signing secret. Otherwise leave push off.

## Bridge authentication

Use `X-Recorder-Bridge-Token` as the sole app token carrier. Keep `X-Requested-With: openmimi-bridge` on mutations and `X-Recorder-Claim` on multipart requests. A token authorizes new imports, including possible transcription charges, and explicit audio attachment to eligible imports for **one connection**.

| Method and exact Worker path | Allowed operation |
| --- | --- |
| `POST /api/recorders/:source/import` | Existing `{recording,attempt}` reservation. Outer `attach:true` selects `attach` on this same route. There is no separate attach endpoint. |
| `PUT /api/recorders/:source/uploads/:id/parts/:n` | Claimed part with exact content length, 8 MiB except the last. |
| `POST /api/recorders/:source/uploads/:id/finish` | Claimed original manifest and ordered `parts`. |

1. Extract these handlers from `routes.ts` into an ingest-only Hono router. In `worker/index.ts` mount it after hooks and the X-Requested-With check, before the global signed-in guard. Apply authentication **on each of the three registrations**. Without a bridge header, use the same extracted `whoIs` middleware as other browser routes. With the header present, run only `worker/recorders/bridge.ts` authentication, never fall back to cookies or Access claims. End each matched request there. Reject a bridge header on remaining API routes before `/session`, login and normal auth. Hooks always require independent vendor proof. Never teach `whoIs` to accept a bridge token.
2. Require exactly one header value matching `^omb_[A-Za-z0-9_-]{43}$`, fetch the DB row by exact source ID and compare the raw SHA-256 digest to the stored hash in constant time. Fail 401 for invalid, mismatched, revoked or unknown tokens, including on env IDs. Verify auth mode, owner existence and bridge eligibility on **every** request. Set `c.var.user` using `principal` and pass the verified source to the handler. Use the same authorized snapshot for capability checks. Allow only local bridge paths in the manifest, even on mixed connections. Do not send cloud credentials to this code.
3. Keep `manifest` provider, kind and content checks, forbidden ownership/URL fields, stable attempts, `accessible`, attachment eligibility, `openClaim` joins and lease/part/fingerprint/revision checks. Bind uploads to owner, provider, source, meeting and claim. A claim alone cannot authorize a part. Validate that a local path is still allowed on parts as well as import/finish. In `import.ts` recheck the row and token hash after R2 completion. Keep `attach.ts` and `store.ts` checks shared with the signed-in path. Rotation/revocation has no grace. No listing, testing, management, jobs, live controls, sync, general meeting API or other connection is reachable with the token.
4. In `bridge/main.ts` and `bridge/client.ts` use a discriminated token or legacy cookie configuration. Token mode needs only `OPENMIMI_URL`, `OPENMIMI_BRIDGE_TOKEN` and the positional connection ID for OpenMimi. Bind the uploader to that ID. Skip `GET /api/session` and send no cookie or user ID. Refuse mixed credential modes. Legacy mode retains `OPENMIMI_COOKIE`, `OPENMIMI_USER` and session principal verification. Keep HTTPS origin validation, redirect rejection, bounded retries with the same attempt and `shared/recorders/bridge.ts` multipart flow. `--list` only talks to local tools. Keep Plaud host checks and temporary-file cleanup. Never print proofs, pass them in argv, forward them to vendor downloads or extend `stdio.childEnv` with them.
5. Behind Access, prefer a narrowly scoped Service Auth policy for the upload paths. Support paired optional `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` in the Node client as `CF-Access-Client-Id` and `CF-Access-Client-Secret` only to the pinned OpenMimi origin in token mode. Access credentials alone never establish the connection owner. Limit the service identity's edge policy to these routes because `auth.ts` also recognizes service `common_name`. If using a bypass instead, restrict it to those exact connection upload paths, retain Worker proof checks and explain that browser Access assertions may then be unavailable there. Never bypass all of `/api/recorders` or `/api`. Without an edge policy permitting the request, Access blocks it before the Worker.

## React flows

Keep `/recorders`, the existing navigation and seven family tiles. In `src/api.ts` add typed create, patch, test, rotate, issue, revoke and disconnect functions over `call`. Keep GET/POST `recorderRequest` and `sendRecording` compatible. Handle 204 without JSON parsing, reject redirects on the recorder root as well as subpaths and never retry secret-generating mutations automatically. Preserve optional error codes on `ApiError` for localized messages.

- In `src/recorders/families.ts` use the shared discriminated summary. Keep connected families first, multiple rows per family, static fallback tiles on load failure, badges and the unavailable Embedded stub. In `Recorders.tsx` replace the setup-only link with **Connect** or **Add another** and a secondary guide link. Show retry on catalog failure. In password mode warn before save that anyone with the password can use and manage the connection.
- Add `ConnectionDialog.tsx` using `Dialog`, `Row`, `Select`, `Checkbox`, `useApp().show` and the `Calendar.tsx`/New dialog patterns. Offer a provider-default label, compatible path choices, and Unassigned or an owned editable folder. Apply the ownership filter **after** `inOrder` so owned children of shared parents remain selectable. Show breadcrumb, inherited visibility and audio-only processing cost. Pre-fill only safe options. Use empty password inputs with saved indicators, explicit **Clear** controls, and omit untouched keys. Disable submit while busy, retain non-secret edits on validation errors, and clear secret inputs on success, close or session change.
- Put the common local choices directly on tiles with a single **Use on this device / この端末で使う** action. It creates a secret-free DB connection using a default label and Unassigned destination. Allow customization in the dialog. For gated profiles require explicit unchecked opt-ins and model/firmware selection before the action. Keep browser permissions and file selection behind a separate user gesture in `RecorderPanel` and lazy `DeviceImport`. A saved connection follows the account, while device access and local keys remain on this device.
- Localize every label, hint, error, status, aria label, clipboard result and confirmation with `T(en, ja)` at render time. Use existing `.recorder-grid`, `.connected`, `.row`, `.picture`, `.field`, `.pair`, `.inline-check`, `.notice` and button styles in `src/styles.css`. Add only scoped wrapping and sizing for URLs, secrets and controls. Keep keyboard focus, visible labels, mobile wrapping and `role="status"` feedback.

### Provider form copy and actions

Use the field matrix above and these help lines. Link the [vendor references](../research/voice-recorder-adapters.md) from the guide. Avoid promising a token export, hard-coded Essential schema or OAuth renewal where the vendor does not provide one.

| Tile | English help | 日本語 |
| --- | --- | --- |
| Pocket | Create an API key in Pocket Settings → Developer → API keys. For push, enter the user ID and optional organization ID from your webhook setup. | Pocket の「設定」→「開発者」→「API キー」でキーを作成します。ウェブフックにはユーザー ID と、必要に応じて組織 ID を入力します。 |
| Omi | Create a developer API key in Omi's developer settings. For push, use the UID from your Omi integration. | Omi の開発者設定で API キーを作成します。ウェブフックには Omi 連携の UID を使います。 |
| Plaud | Enable Cloud Sync. Use the OAuth access token issued for Plaud MCP. If you cannot export it, sign in to the local MCP tool and use the bridge. Use Plaud CLI for audio. | クラウド同期を有効にし、Plaud MCP 用の OAuth アクセストークンを入力します。取得できない場合はローカルの MCP ツールにログインし、ブリッジを使います。音声には Plaud CLI を使います。 |
| Nothing Essential | Copy the HTTPS URL and bearer token from Essential's MCP setup. Enter the read tool names shown for your account. | Essential の MCP 設定から HTTPS URL とトークンをコピーし、アカウントに表示される読み取りツール名を入力します。 |
| OneMira | Select an OKF Markdown file and optional matching WAV, or run the local MCP bridge. For hosted MCP, get the URL and token from your server's settings. | OKF の Markdown と同名の WAV（任意）を選ぶか、ローカル MCP ブリッジを使います。ホスト型 MCP の URL とトークンはサーバー設定で確認します。 |
| Seeed reSpeaker Clip | Connect by USB and select a recording from the mounted drive. | USB で接続し、表示されたドライブから録音ファイルを選びます。 |
| HiDock | Check your model and firmware, close companion apps and opt in to both unofficial and experimental USB access. | 機種とファームウェアを確認し、専用アプリを閉じて、非公式接続と実験的な USB 機能の両方に同意してください。 |

For Omi BLE explain that Connect starts capture and Stop and import uploads WAV. For Pocket BLE require the unofficial checkbox, firmware, recording date and authorized local session-key file. Collect the date and file only in `DeviceImport`. Replace its operator-only comment and hard-coded opt-in booleans with validated flags from the user profile or enabled env descriptor. Explain in both languages that the browser supports BLE and Wi-Fi AP requires a host implementing `WifiApTransport`. Preserve secure-context, browser capability, protocol and cancellation checks.

### Connected state and promo

- Show label, copyable ID, destination, path names, status, last successful sync via `when`, masked presence and recovery guidance. Reuse `RecorderPanel` for paging, audio selection, progress, imports and meeting links. Add `ConnectionActions.tsx` for Edit, Test and Disconnect. Use `Library.Confirm` for Disconnect. Confirm that imported meetings stay, deliveries and bridge access stop, and a new connection may import duplicates. For env profiles keep sync/import and show `T("Managed by server config", "サーバー設定で管理されています")`. Omit management controls.
- For push show a persistent copyable URL, Omi event URL variants with encoded UID, required headers and relay guidance. Show **Rotate secret** with the five-minute overlap warning. For bridge-eligible connections offer Generate, Rotate and Revoke, creation time and a copyable sample command containing the connection ID only. Confirm immediate invalidation before replacing a token.
- Use a dedicated one-time dialog for a newly generated webhook secret or bridge token. Separate URL and proof copy buttons via `navigator.clipboard.writeText`, selectable fallback on denial, explicit “Copy now / 今すぐコピーしてください” and a close action. Hold plaintext only in transient dialog state, clear on close, navigation, session change or page hide. Never send it to a toast, URL, preferences, analytics or catalog cache. If a reply is lost, reload first and offer rotation.
- Fix the session-keyed WeakMap in `useCatalog` so a settled promise cannot survive a mutation. Key requests by Session and `useApp().version`, discard stale completions, and refetch on change and return to focus. Use `attempt` (already calls `changed()`) or explicit `changed()` after direct dialog saves. Keep secrets outside that cache. Maintain both `Library.tsx` placements and `New.tsx`'s `RecordDialog` with its close-on-open callback. `showPromo` requires a successful complete empty list and no dismissal. Hide during loading, error, incomplete env data or any connection including env rows with zero paths. Reappear after the last disconnect only if undismissed.

## Verification plan

Use strict TypeScript and Vitest. Keep `vitest.config.ts` on the Cloudflare plugin with `remoteBindings:false` and a deterministic test-only ring. Override it explicitly for missing/broken key cases. Retain `test/recorders/providers.ts` env fixtures. Extend its `recorderProvider` and `test/providers.ts` outbound dispatch with a Pocket list page, Omi list, MCP initialize/notify/list/close and token-specific failures. Handle asynchronous MCP bodies before falling through to the existing provider mocks. Never contact live vendors in CI.

| Suite | Required cases and assertions |
| --- | --- |
| `test/recorders/migration.test.ts` | Give Miniflare a second test-only D1 binding. `test/setup.ts` already applies every migration to `DB`. Use `applyD1Migrations` on the second database through 0019, seed personal and shared users, folders, calendar, meetings and all six recorder tables, including a tombstone, claim, active session, chunk, checkpoint, pending job and attachment. Apply 0020 with the same ledger, then reapply. Compare old rows, indexes, triggers and `PRAGMA foreign_key_check`. Test owner cascade with a disposable user, duplicate IDs/webhook IDs, partial envelopes and open-session uniqueness. Also cover a fresh install. |
| `crypto.test.ts` | Round-trip Unicode data, different IVs for identical input, no plaintext in persisted rows, wrong user/ID/provider/purpose/key ID, tampered bytes/tag/IV, invalid base64, duplicate IDs, wrong lengths, missing key and old-key removal. Write k1, read with k2+k1, rewrap all three purposes, read with k2 only. Race rewrap with rotation and verify no lost update or extended grace. |
| `connections.test.ts`, `security.test.ts`, `test/api.test.ts` | Exercise all methods with `exports.default.fetch` and the password login helper. Test unsigned, bad-cookie and missing-CSRF requests. Use `test/people.ts`'s `serveKeys`, `person` and `idOf` for two Access users including an admin. Assert isolation for list, all actions, jobs, imports, claims, live and checkpoints. Exercise mode switches and shared management by two password sessions. Verify folder ownership, edit-only grants, nested folders, deletion and transfer after save. |
| Management and fallback | Cover every path and option, invalid provider combinations, unsupported firmware, both HiDock gates, disabled stub, unknown fields, owner injection, oversized JSON, malformed endpoint/host and replacement of endpoint without new bearer. Test omission versus null, local switch, concurrent edits, push enable/disable/rebind and token invalidation. Assert mixed DB/env catalog, disabled/missing credentials, same label, max-length env ID, malformed env, read-only management and env workflow continuity. Scan responses, errors, job input/result and staged events for sentinel secrets. Confirm no-key local create/import/token and list/delete still work, while hosted operations and push setup fail 503. |
| `cloud.test.ts` and Test route | Assert exact REST URL, bearer, page limit and empty-page success. Check MCP read discovery, missing/writable tools, timeout, bad JSON, redirects, upstream 401/403/429/5xx and cleanup. No tool calls, files, meetings, jobs or cursor writes. No network for local/push-only. Confirm localized configuration-only result and safe status transitions. |
| `routes.test.ts` and hook tests | Two owners with the same provider and UID get distinct URLs. Swap IDs, secrets and providers. Verify raw Pocket whitespace, UTF-8, timestamp boundaries, organization and replay. Check Omi missing/wrong/duplicate UID, day rules, wrong header, live session isolation and delivery IDs. With a fixed clock check old proof at −1, 0, 300000 and 300001 ms, two rotations, stable URL, expired-key cleanup, disabled push and disconnect. Test both shipped prefixes and provider-only alias with zero, one and multiple candidates. Assert no staging on failed proof. |
| Workflow and storage | Exercise DB pull/push convergence and page resume with `vi.waitFor`, owner-only job reporting, stale input, config edits during fetch, expired leases and disconnect during queued work, live capture or multipart. Check no cursor advance on failure, error recovery, no status resurrection, R2 cleanup and survival of existing meetings/items/tombstones. Retain claim, explicit attachment, public link, ASR and cancellation tests. |
| Worker bridge tests and `bridge/test/bridge.test.ts` | Compare persisted hash to an independent raw SHA-256 vector. With no cookie import text, upload parts, finish and explicitly attach. Deny missing, malformed, wrong, rotated, revoked and cross-connection tokens including two connections of the same user. Try mixed cookie/token, wrong claim/meeting, path removal, env IDs, other verbs, extra segments, list/sync/live/jobs/management/session and unrelated APIs. Check token mode skips session, pins origin and ID, omits cookies, scopes Access headers and never leaks to children or vendor requests. Keep cookie-mode and multipart retry tests. |
| `families.test.ts`, new form helper tests, `hardware.test.ts` | Exercise pure payload construction, required fields, omitted and cleared secrets, bridge availability, opt-ins, disabled buttons, provider grouping, env-only and mixed sources, removal of last connection, dismissal, stale requests and account switches. Keep synthetic BLE, USB and OKF fixtures. |

Run `npm run typecheck`, `npm test`, `npm run build`, `npm run build:extension`, `npm --prefix bridge ci`, `npm --prefix bridge run typecheck`, `npm --prefix bridge test` and `npm --prefix bridge run build` on Node 22+. In a browser, walk both languages, narrow and wide layouts, sign-out while a dialog is open, keyboard and clipboard denial, local picker cancellation, a cloud sync, rotation and disconnect. Check promo changes on Library and New without a reload. Verify the secret disappears after close, history navigation and reload. Separately smoke-test vendor setup instructions and actual Access policy on staging with consenting test accounts. Record untested device/firmware combinations explicitly.

## Rollout and recovery

1. Update `docs/voice-recorder-adapters.md` with self-service setup first, matrix, account visibility, error recovery, Test scope, webhook proof and overlap, URL variants, bridge commands, costs, retention and disconnect behavior. Move existing JSON examples to **Deprecated server configuration**. Keep the old callback URLs and cookie instructions there. Warn against running both configurations for the same account. Switching IDs cannot preserve prior deduplication automatically.
2. Update `README.md` sections **Voice recorders**, **Who can sign in**, **Settings**, **What leaves your account** and local/deploy instructions. Explain which vendor requests Test sends. Add a commented `# ENCRYPTION_KEY=` placeholder with ring syntax to `.dev.vars.example`, and mark `RECORDER_SOURCES` and `RECORDER_CREDENTIALS` deprecated. Add `ENCRYPTION_KEY?: string` to `__BaseEnv_Env` in `worker/optional.d.ts`. Regenerate `worker/env.d.ts` with `npm run types` and review the diff. Wrangler omits commented optional bindings, so the generated file may stay unchanged. Never edit generated runtime types by hand or expose keys through Vite.
3. **Before merge or deployment to an existing Worker**, generate a distinct 32-byte random key per environment with `openssl rand -base64 32`. Store the complete `k1:<output>` ring in a password manager and supply it interactively to `npx wrangler secret put ENCRYPTION_KEY`. Verify the binding name via `npx wrangler secret list`. Keep old keys during rotation and use a separate development ring in ignored `.dev.vars`. Do not overwrite an existing ring with fresh material. Retain both legacy secrets. An intentionally local-only installation may omit the key and must pass the no-key smoke test.
4. Verify the target account, Worker and D1 binding in `wrangler.jsonc`. Record a D1 Time Travel recovery point or protected export. Run `npx wrangler d1 migrations apply DB --local` and rehearse on populated staging. For existing production run `npx wrangler d1 migrations list DB --remote`, confirm the expected migration order, then `npx wrangler d1 migrations apply DB --remote` from the reviewed checkout **before traffic reaches new code**. Recheck the ledger, table, indexes, foreign keys and existing counts. Stop on failure. The first migration command in `npm run deploy` tolerates errors to bootstrap new installations, so it cannot be the sole production check. The old Worker can run with 0020 present.
5. Verify `FILES`, `DB`, `RECORDER_SYNC`, `RECORDER_LIMIT`, daily scheduled cleanup, `PROCESS` and public `APP_URL` in the correct environment. Keep the existing large-recording `/p` guidance separate from webhook and bridge policies. On a fresh button deployment, let provisioning create resources, set the secret and confirm migrations before enabling hosted connections. Deploy through the existing process. Smoke-test one old env source, secret-free file import, hosted Test and sync, invalid then valid callback, bridge upload and revocation, and cross-user denial.
6. Document a Node 22+ example after building the bridge. Set `OPENMIMI_URL` and inject `OPENMIMI_BRIDGE_TOKEN` privately. Run `node bridge/dist/main.js "$CONNECTION_ID" plaud FILE_ID` or `node bridge/dist/main.js "$CONNECTION_ID" onemira SESSION_ID`. Use `plaud-audio FILE_ID` with `PLAUD_AUDIO_HOST` for CLI audio. Install and sign in to vendor tools locally. Revoke unused tokens and remove obsolete edge policies.
7. To roll back, pause new deliveries and bridges, drain or stop DB-backed jobs, then restore the prior Worker and frontend. Keep 0020, all keyring entries, env sources and meeting files. The prior resolver sees only env IDs. Restore the compatible Worker and ring before resuming DB callbacks. For a lost key restore the protected ring first. If unrecoverable, reconnect affected accounts and replace proofs. Never log or export decrypted secrets for recovery.
