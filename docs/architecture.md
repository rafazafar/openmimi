# Module boundaries

Run `npm ci` and `npm ci --prefix tools` from the repository root.
The tools directory keeps the TypeScript version for the ESLint parser separate from the application compiler.

- Use `shared` for data contracts and functions that run on the client and server. Keep React and Worker dependencies outside this directory.
- Import speech and language providers through `worker/providers.ts` and `worker/ai.ts`. Put provider requests and response conversion in the adapter.
- Use `worker/meetings/lifecycle.ts` for status changes. Keep the run ID and status in write conditions. Commit related writes in one database batch.
- Keep meeting queries independent of HTTP handlers. Use `worker/meetings/read.ts` to assemble the meeting.
- Extract a shared control before a second page imports the first page for that control.

Run `npm run lint`, `npm run check:dependencies` and `npm run check:duplicates` before a pull request.
Run `npm run format` to format all sources. To format one file, run `npm run format -- path/to/file.ts`. Run `npm run format:check` for a read-only check.
Run `npm run typecheck`, `npm test`, `npm run build` and `npm run build:extension` to verify the application.

## Shared components

Use `src/ui.tsx` for basic controls. Use `Dialog` with `submit` for a form with Cancel and one submit button. Supply `actions` for a custom footer. Use `SearchInput` with `plain` when the parent supplies the icon and layout. Use `AsyncState` for loading, error and retry messages. Use `InlineError` for a form or a list. Supply `onRetry` if the user can repeat the request.

Pass a stable function to `useResource`. Use `useCallback` when a request depends on an ID. Set `version` to refresh data after a change. Set `enabled` to false to clear the result and stop new requests. The hook ignores late responses. It keeps the last result during a refresh. Use `reload` for retries and `setData` for local edits. For a cached list, use `useCachedResource`. Give each session a separate cache. Use the filters as the key.

Use `useCalendarChange` to save calendar settings. It clears the cached periods after a successful save. Supply a callback to update other data, such as the routing rules.

Use `useSelection` for rows with a string ID. Give `selectAll` to `Checkbox`. Only visible rows count in bulk actions. Set `keepHidden` to retain selections outside the current filter.

Keep page layout in the page component. Keep feature logic in the corresponding directory under `src`. The `knowledge`, `library`, `meeting`, `automations`, `calendar` and `recording` directories contain these components and hooks. Keep provider requests in adapters.

Use `sessionSpeech` from `shared/speech.ts` in the app and extension. The session can specify live transcription separately. The recording engine controls video links and vocabulary. Use `LiveTranscript` for the live text in both clients.

## Browser checks

Run `npm run build` and then `npm run test:browser` with Chromium installed.
Set `CHROME` to use a specific executable. Each browser test uses a separate browser and synthetic data.
Run `npm run test:components` to test shared controls in isolation. This command builds the test page in memory. Run `npm run test:workflows` after the app build to test automations, calendars and recording. Both commands are part of `npm run test:browser`.
Use `serveWorkspace` in `test/fixtures/home.mjs` for local pages with simulated API responses.
Use the factories in `test/factories` to create fresh data for each test. Use `meetingRow` in a D1 batch or call its `run()` method.

## Add a recorder with a cloud API

1. Add a folder in `shared/recorders/providers`. Put public metadata in `manifest.ts` and the implementation in `adapter.ts`. Use the name of the credential field only. Keep credentials on the server.
2. Register the manifest in `shared/recorders/providers/registry.ts`. The first path is the default in the connection form. Declare the supported filters, import options and paths.
3. Register the constructor in `worker/recorders/providers.ts`. REST probes list one item. MCP probes check tool names. Keep webhook verification and hardware transports specific to each protocol.
4. Add synthetic responses to the recorder tests. Run `npm test -- test/recorders`. The manifest tests check each provider and reject missing credentials.
5. Run the browser checks. For bridge changes, run `npm ci --prefix bridge`, `npm --prefix bridge run typecheck`, `npm --prefix bridge test` and `npm --prefix bridge run build`.

## API clients

Import the client for the feature from `src/api`. Use `transport.ts` for session headers, error handling, timeouts and retries. The extension sets the server origin before it makes requests. Use `upload.ts` for multipart recording uploads and `recorders.ts` for recorder connections and reservations.

## Library writes

The contracts in `shared/contracts/library.ts` define folder creation, folder edits and sharing changes. The Worker checks the input with Valibot. The browser checks the response. The contract tests check the registered routes.

- Send `POST /api/folders` with a name and optional parent ID and privacy flag. The response contains the new ID.
- Send `PATCH /api/folders/:id` with a name or parent ID. Omit the parent ID to keep the current location. A null parent ID identifies the root. A folder must stay inside a project.
- Send `PATCH /api/{folders|meetings}/:id/sharing` with `everyone`. Send `PUT /api/{folders|meetings}/:id/sharing/:person` with `level`. Use 0 to remove access, 1 to permit reading or 2 to permit editing.

The library service checks ownership, moves and inherited permissions. The repository repeats the cycle check in the database write to protect concurrent moves.

## Meeting edits

The Worker checks access before it processes meeting edits. Use the schemas in `shared/contracts/meetings.ts` on both sides of the API. The client uses `endpoint` to encode the path parameters.

| Method and path under /api | Input | Result |
| --- | --- | --- |
| PATCH /meetings/:id | Optional title and folderId | 204 |
| PATCH /meetings/:id/segments/:idx | Optional text and speaker | 204 |
| PUT /meetings/:id/speakers/:speaker | Name | 204 |
| PUT /meetings/:id/summary | Summary, integer rev and optional language | New rev |

A conflicting revision returns 409. Reload the current version before you apply another edit.

## Shared data types

| File in shared | Responsibility |
| --- | --- |
| accounts.ts | People, workspace settings and session data |
| library.ts | Folder hierarchy, access levels and list views |
| meetings.ts | Meeting data, transcript segments, status and input languages |
| sharing.ts | Public links and shared records |
| uploads.ts | Multipart sizes and part receipts |

Use type-only imports for types. The compiler checks imports, return paths, overrides and switch statements.

## Transcript and annotation changes

Use `PUT /api/meetings/:id/lines` with an array of line changes in `lines`. Each change has an index `idx`, the previous text `was` and the new `text`. The Worker changes only lines that still match. It returns the count in `changed`.

Use `POST /api/meetings/:id/merge` with an index `idx` to join a line to the previous one. Omit the index to join adjacent lines by the same speaker. The response contains the count in `merged`. The database batch moves highlights and clears affected translations.

## API reference

See [the method and path list](../shared/contracts/routes.ts). Add the prefix `/api` to each path. Replace each parameter that starts with `:` with one encoded path segment. Query parameters are separate.

Update the list when you add or change a route. The route test compares the list with the mounted Worker. The client checks dynamic segments before it sends a request. Keep authorization and input checks in the Worker.

## Database access

Use a feature repository for SQL. Small features have a file in `worker/repositories`. Larger features keep the repository in the feature directory. Each function binds the values and returns a prepared statement. The caller can combine statements in a single atomic batch. The linter rejects direct calls to `prepare` in files that create a Hono router.

## Recorder imports

Use the recorder index in each runtime. Import the standalone RecorderPromo component directly to keep the upload dialog independent of the recorder page. A provider with local input must declare `localKind`. Set `picker` for a browser device or file picker. For webhooks, set `webhookSecret` to the name of the secret. The registry tests check these settings.

Keep request construction and polling in `src/recorders/model/sync.ts`. The panel shows the result and translates errors. A timeout leaves the server job active.

Use `worker/recorders/media.ts` for audio imports. The same code handles direct and presigned uploads. Keep the claim and upload ID in checks for size changes and cleanup.
Use `worker/recorders/plaud-oauth.ts` for the Plaud connection flow. The `plaud` directory keeps provider requests, connection data and token refresh logic separate.

## Automated checks

The duplicate check uses `tools/duplication.json`. It fails when a matching block has at least 8 lines and 60 tokens. The check excludes migrations, generated files and installed dependencies.

The quality workflow checks formatting, lint rules, module dependencies, duplicate code, types, tests and builds. It runs on pull requests and on pushes to main. It also installs, checks, tests and builds the standalone bridge.

The meetings feature exposes the HTTP router through its index. Use the lifecycle and translation modules directly for background jobs. This keeps HTTP setup out of the jobs. The library, notes and recorder features expose their Worker APIs through their index files.

Use the recorder manifest for provider options, bridge examples and webhook capabilities. Keep the signature checks for each webhook protocol in the webhook handler. The linter checks for direct comparisons of provider names in recorder features.
