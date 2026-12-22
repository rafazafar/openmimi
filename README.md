# OpenMimi

Self-hosted meeting transcription for Japanese and English. An open-source alternative to Notta that runs in your own Cloudflare account.

- Record the microphone, a browser tab, or both, or upload an audio or video file up to 4 GB.
- Get a transcript with speakers and times. Rename speakers, correct lines, and click a time to hear it.
- Get minutes with decisions and action items, each linked to the moment it was said.
- Keep recordings in folders, inside each other if you like. Drag them, or select several and move them together.
- Search every title and transcript with ⌘K. Export Markdown, plain text or subtitles.
- Use it in English or Japanese, in light or dark.

There is no live transcription: the transcript appears after the meeting ends. Greyed-out items in the app are planned and do nothing yet.

## Deploy to Cloudflare

You need Node 22 or later, a Cloudflare account on the Workers Paid plan, and an [ElevenLabs API key](https://elevenlabs.io/app/settings/api-keys). An OpenAI API key, or a key for another server that supports OpenAI's Responses API, is optional and only used for minutes.

The free Workers plan allows 10 ms of processing per step, which long transcripts are likely to exceed.

```bash
npm install
npx wrangler login
npm run deploy
npx wrangler secret put APP_PASSWORD          # or use Cloudflare Access, see below
npx wrangler secret put ELEVENLABS_API_KEY
npx wrangler secret put OPENAI_API_KEY
```

The first deploy creates the database and storage bucket.

## Who can sign in

Everyone who can sign in can read, edit and delete every meeting. There are two ways to control who that is.

**Shared password.** Set `APP_PASSWORD` to something long.

**Cloudflare Access.** People sign in with their own email, and you choose which addresses or domains are allowed.

1. In the Cloudflare dashboard, open **Workers & Pages**, select **openmimi**, then **Access**, and protect all traffic with a policy for your people.
2. In **Zero Trust**, open the application that step created and copy its **Application Audience (AUD) tag**.
3. Tell OpenMimi about it. The team domain looks like `your-team.cloudflareaccess.com`.

```bash
npx wrangler secret put ACCESS_AUD
npx wrangler secret put ACCESS_TEAM_DOMAIN
```

OpenMimi then ignores `APP_PASSWORD` and checks the signature of every Access sign-in, so it stays locked even if the Access rule is removed.

## Run locally

```bash
npm install
cp .dev.vars.example .dev.vars   # then fill in the keys
npm run dev                      # http://localhost:8787
npm test
```

## Settings

Change these under `vars` in `wrangler.jsonc`.

| Name | Purpose |
| --- | --- |
| `ELEVENLABS_BASE_URL` | Use a regional ElevenLabs server, for example `https://api.eu.residency.elevenlabs.io`. |

OpenAI generates the minutes unless you name another server that supports its Responses API. Set these as secrets, so that the address of a private server stays out of the repository. The server must be reachable from the internet over HTTPS.

| Name | Purpose |
| --- | --- |
| `OPENAI_BASE_URL` | The server's address, for example `https://router.example.com/v1`. |
| `SUMMARY_MODEL` | The model that generates the minutes. It must support structured output. |

## What leaves your account

Recordings are stored in your R2 bucket and transcripts in your D1 database. The audio is sent to ElevenLabs. If you set `OPENAI_API_KEY`, the transcript text is sent to OpenAI, or to the server in `OPENAI_BASE_URL`, with a request not to store the response. Each provider's own data policy applies.

## How it works

`worker/` is the API and the background job, `src/` is the web app, and `shared/` holds the types and transcript code both use. An upload goes to R2 in 8 MB parts. A Cloudflare Workflow then streams it to ElevenLabs Scribe v3, saves the transcript, and asks the AI server for the minutes. If the minutes fail, the transcript is still kept.
