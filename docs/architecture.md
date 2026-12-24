# Module boundaries

Run `npm ci` and `npm ci --prefix tools` from the repository root.
The tools directory keeps the TypeScript version for the ESLint parser separate from the application compiler.

- Use `shared` for data contracts and functions that run on the client and server. Keep React and Worker dependencies outside this directory.
- Import speech and language providers through `worker/providers.ts` and `worker/ai.ts`. Put provider requests and response conversion in the adapter.
- Use `worker/meetings/lifecycle.ts` for status changes. Keep the run ID and status in write conditions. Commit related writes in one database batch.
- Keep meeting queries independent of HTTP handlers. Use `worker/meetings/read.ts` to assemble the meeting.
- Extract a shared control before a second page imports the first page for that control.

Run `npm run lint` and `npm run check:dependencies` before a pull request.
Run `npm run format -- path/to/file.ts` to format a file.
Run `npm run typecheck`, `npm test`, `npm run build` and `npm run build:extension` to verify the application.

## Browser checks

Run `npm run build` and then `npm run test:browser` with Chromium installed.
Set `CHROME` to use a specific executable. Each browser test uses a separate browser and synthetic data.
Use the factories in `test/factories` to create fresh data for each test. Use `meetingRow` in a D1 batch or call its `run()` method.
