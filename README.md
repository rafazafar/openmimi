<div align="center">

<img src="public/icon.svg" width="72" height="72" alt="">

# OpenMimi

**Open-source, all-in-one meeting transcription and sharing.**

Record a meeting, get the transcript and minutes, find anything later, and share it.<br>Hosted in your own Cloudflare account. An alternative to Notta.

[Website](https://openmimi.zafar.dev) &nbsp;·&nbsp; [Features](#features) &nbsp;·&nbsp; [Deploy](#deploy-to-cloudflare) &nbsp;·&nbsp; [Privacy](#what-leaves-your-account) &nbsp;·&nbsp; [Roadmap](https://github.com/rafazafar/openmimi/issues/1) &nbsp;·&nbsp; [MIT License](LICENSE)

<a href="https://deploy.workers.cloudflare.com/?url=https://github.com/rafazafar/openmimi"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/meeting-dark.png">
  <img src="docs/meeting-light.png" alt="A meeting in OpenMimi. The transcript, in mixed Japanese and English, is on the left. The minutes are on the right, and each decision and action item has a link to the moment it was said.">
</picture>

<br>

<sub>耳 <i>mimi</i> is Japanese for “ear”. The meeting shown is sample data.</sub>

</div>

<br>

## Features

**Record or import.** Record the microphone, a browser tab, your screen or your camera, with or without video. Upload a file up to 4 GB, or paste a link to a file, a YouTube video or a TikTok video.

Select **Save to** to find a project or folder. To create a project, select **New project**, enter its name and select **Create and select**. With a personal account, only you can edit the new project unless you select **Workspace**.

**Read the transcript.** Transcribed lines have a speaker and a time, in Japanese, English, or both in the same meeting. You can also read along while you record. Correct lines, find and replace, merge lines, and translate the transcript into any of 18 languages. Teach the speech recognition your names and terms.

**Get the minutes.** Decisions and action items link to the moment they were said. Pick a template or write your own, edit the result, or view it as a mind map. Select **+** beside the summary language to generate another version. Select a saved language to read or edit it without another AI request. The browser remembers your selection for each meeting. A public link shows the latest generated version.

**Watch a recording.** For stored video, select **CC** for captions. Select a saved translation to change the caption language. Playback speeds range from 0.25× to 2×. Press **T** for theater mode, **F** for full screen, **C** for captions, **K** to play or pause, and **M** to mute. Press **J** or **L** to skip back or forward 10 seconds.

**Share it.** With [Cloudflare Access](#who-can-sign-in), give colleagues access to a recording or a whole folder, or keep it private. Public links open without signing in, and can have an expiry date and a password. Export Markdown, plain text or subtitles, or download the recording itself.

**Ask AI.** Ask about one meeting or all of them. Answers link to where it was said.

**Work from your calendar.** With [Cloudflare Access](#who-can-sign-in), each person can [connect Google Calendar or Outlook](#calendars), see what is coming up, join a call and record it from its event, and open the record from there later.

**Catch up on a project.** Open **Knowledge** to see actions, deadlines, decisions, open questions, risks, people and terms. Select a status count to filter work. Open **Project info** to edit the same people and terms, including aliases and pronunciations. Follow an entry to its transcript. Compare sources when they disagree. New projects update automatically by default. Admins can change the default in **Settings → Meeting defaults**. Editors can change it for each project. See [Project knowledge](docs/project-knowledge.md).

**Mark what matters.** Add bookmarks, highlights, comments and attachments.

**Keep it organized.** Give each client or piece of work its own project, with its folders and members, and search every title and transcript with <kbd>⌘</kbd> <kbd>K</kbd>. Deleted recordings go to the trash first. Rules can sort, translate and prepare recordings, or clear out old ones.

**Use it anywhere.** The app is in English and Japanese, has light and dark modes, and installs on a phone or computer from the browser.

> [!NOTE]
> Greyed-out items in the app are planned and do nothing yet. The [roadmap](https://github.com/rafazafar/openmimi/issues/1) lists them.

## Deploy to Cloudflare

You need:

- A Cloudflare account on the Workers Paid plan. The free plan allows 10 ms of processing per step, which long transcripts are likely to exceed.
- Optional: an [ElevenLabs API key](https://elevenlabs.io/app/settings/api-keys), to transcribe with Scribe v3.
- Optional: an OpenAI API key, or a key for [another server](#settings) that supports OpenAI Responses or Chat Completions, for minutes, Ask AI, insights, translation and project knowledge.

Without these keys, OpenMimi uses Cloudflare Workers AI: Deepgram Nova-3 for transcription and gpt-oss-120b for the rest. Cloudflare bills this to your account after a free daily allowance. Live transcription, YouTube and TikTok links, and My Vocabulary work only with ElevenLabs.

### With the button

<a href="https://deploy.workers.cloudflare.com/?url=https://github.com/rafazafar/openmimi"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>

1. Select the button. Cloudflare copies this repository to your GitHub or GitLab account.
2. Enter a password for signing in. Keep the suggested names, then deploy.
3. Open the address Cloudflare shows you, and sign in.

To manage providers in the app, see [AI models](#settings). To supply server defaults, open **Workers & Pages** in the Cloudflare dashboard, select your Worker, then **Settings > Variables and Secrets**. Add `ELEVENLABS_API_KEY` or `OPENAI_API_KEY` as a secret. To use only ElevenLabs for transcription, remove language model overrides, omit OpenAI and Knowledge secrets, and remove `ai` from `wrangler.jsonc`.

Changes you push to your copy deploy automatically. For a new installation, confirm migrations and set the optional recorder key after provisioning. **Before updating an existing installation**, follow the [recorder rollout and recovery steps](docs/voice-recorder-adapters.md#operator-rollout-and-recovery). Back up D1 and provision the key for hosted secrets. Check `npx wrangler d1 migrations list DB --remote`. Run `npx wrangler d1 migrations apply DB --remote` through 0032 before you merge to a branch that deploys automatically.

### From your computer

You also need Node 22 or later.

**1. Deploy.** The first deploy creates the database and the storage bucket.

```bash
git clone https://github.com/rafazafar/openmimi.git
cd openmimi
npm install
npx wrangler login
npm run deploy
```

**2. Add your keys.** Each command asks for the value.

```bash
npx wrangler secret put APP_PASSWORD          # or use Cloudflare Access, see below
npx wrangler secret put ELEVENLABS_API_KEY    # optional
npx wrangler secret put OPENAI_API_KEY        # optional
```

**3. Open the address** that `npm run deploy` printed, and sign in.

## Who can sign in

| | Shared password | Cloudflare Access |
| --- | --- | --- |
| **Sign in with** | One password for everyone | Your own email |
| **Accounts** | None, because nobody can be told apart | One for each person |
| **Permissions** | Everyone can read, edit and delete everything | Projects have members. Folders and recordings can be shared with more people |
| **Set up with** | `APP_PASSWORD`, set to something long | The steps below |

Both sign-in methods support public links. Under **Settings → Security**, enable **Public links**. Open a recording, select **Share**, then turn on **Public sharing**. Send the link and keep the workspace password private.

With a shared password, all password holders act as `everyone` and can use, edit, rotate and disconnect shared recorder connections. With Access each verified identity manages only its own connections, including admins. Setting either Access variable disables password login. Verification requires both. Switching modes never transfers connections.

### Set up Cloudflare Access

1. In the Cloudflare dashboard, open **Workers & Pages**, select **openmimi**, then **Access**. Protect all traffic with a policy that lists the addresses or domains you allow.
2. In **Zero Trust**, open the application that step 1 created and copy its **Application Audience (AUD) tag**.
3. Give OpenMimi the tag and your team domain, which looks like `your-team.cloudflareaccess.com`.

```bash
npx wrangler secret put ACCESS_AUD
npx wrangler secret put ACCESS_TEAM_DOMAIN
```

These settings are optional:

- **`ADMIN_EMAIL`**: the address of the first admin. Admins change the workspace settings, see everyone's usage and make others admins under **Settings → Members**. Without it, everyone who signs in can change the workspace settings.
- **Recordings over 99 MB**: Cloudflare does not let a Workflow send more than 100 MB at once, so ElevenLabs fetches larger recordings from your address instead. In **Zero Trust**, add an Access application for the path `/p` of your address, with a **Bypass** policy for everyone. Each recording gets a random address there that works only while it is being transcribed. Without this, larger recordings cannot be transcribed.
- **Public links**: an admin turns them on under **Settings → Security**. The owner of a record can then make a link that opens it without signing in. They choose whether it shows the transcript, the minutes and the recording, when it expires, and whether it asks for a password. They need the same **Bypass** policy for `/p`.

If you enable [recorder webhooks](docs/voice-recorder-adapters.md#webhooks), bypass Access only for the exact callback paths. The Worker verifies each delivery separately. Keep the rest of the API behind sign-in.

OpenMimi then ignores `APP_PASSWORD` and checks the signature of every Access sign-in, so it stays locked even if the Access rule is removed.

New recordings are open to everyone in the workspace unless you change that under **Settings → Security**. Recordings made before you switched stay open to everyone.

When you set `ADMIN_EMAIL`, admins can use these options in **Settings**.

- **Resources** shows how many recordings and how much storage each person has. When someone leaves, an admin can transfer everything they own to a colleague. Admins see totals, not private recordings, and cannot transfer recordings to themselves.
- **Security** has an activity log of who opened, exported, shared or deleted what. It goes back 365 days. Names of recordings the admin cannot open stay hidden.

### Emails

OpenMimi can email people when a recording is finished, when something is shared with them, and about comments. It needs Cloudflare Access and a [Resend](https://resend.com) account with a verified domain. Set `RESEND_API_KEY`, `EMAIL_FROM` (such as `OpenMimi <notify@example.com>`) and `APP_URL` (the address people open). Everyone chooses their own emails under **Settings → Notifications**.

### Calendars

Each person can connect their own Google or Outlook calendar under **Integrations & Apps**, and sees only their own events. It needs Cloudflare Access, and an app that you register with Google, Microsoft or both. OpenMimi reads the next 14 days, only while someone has it open, and stores no events. It starts with the main calendar, and **Choose calendars** adds others, such as a team calendar or one that a colleague shared. All-day events and events you declined are left out. Nothing is recorded automatically.

In the steps below, `<your address>` is where people open OpenMimi, such as `mimi.example.com`.

**Google**

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable the **Google Calendar API**.
2. Open **Google Auth Platform** and name the app. Under **Audience**:
   - With Google Workspace, choose **Internal**. Only people in your organization can connect.
   - Otherwise choose **External**, then publish the app to **Production**. An app left in **Testing** disconnects people after 7 days. Until Google has verified it, people see a warning that the app is unverified, and at most 100 people can connect.
3. Under **Data Access**, add the scopes `openid`, `.../auth/userinfo.email`, `https://www.googleapis.com/auth/calendar.events.readonly` and `https://www.googleapis.com/auth/calendar.calendarlist.readonly`.
4. Under **Clients**, create a client of type **Web application** with the authorized redirect URI `https://<your address>/api/calendar/google/callback`.
5. Give OpenMimi the client ID and secret.

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

**Microsoft**

1. In the [Microsoft Entra admin center](https://entra.microsoft.com/), open **App registrations** and select **New registration**. Choose who can connect, and add a redirect URI of type **Web**: `https://<your address>/api/calendar/microsoft/callback`.
2. Under **API permissions**, add these delegated Microsoft Graph permissions: `Calendars.ReadBasic`, `offline_access`, `openid`, `email` and `profile`. Some organizations require an admin to consent to them.
3. Under **Certificates & secrets**, create a client secret and note when it expires.
4. Give OpenMimi the application (client) ID and the secret value.

```bash
npx wrangler secret put MICROSOFT_CLIENT_ID
npx wrangler secret put MICROSOFT_CLIENT_SECRET
```

If you registered the app for your organization only (single tenant), also set `MICROSOFT_TENANT` to your tenant ID.

What OpenMimi keeps to reach a calendar is encrypted with the client secret. If you replace a secret, everyone who used it has to connect again. **Disconnect** deletes it, and also withdraws the access at Google. Microsoft has no way for an app to do that, so people remove it in their Microsoft account.

## AI assistants

To use selected meetings with any assistant, open **Projects → All projects**, select the records and choose **Export Markdown**. The file includes minutes, transcripts and links to the original records. Check the file before you upload it.

For a personal installation with a shared password, you can connect an MCP client directly. The connection is off until you create a key. If you update an existing installation, apply D1 migration `0025_assistant_key.sql` with the other migrations.

1. Open **Integrations & Apps → AI assistants (MCP)**. Copy the server URL and select **Create key**. Save the key now. OpenMimi stores only its hash.
2. In Claude, add a custom connector. Enter the URL, select bearer token authentication and paste the key. For other clients, use Streamable HTTP at `https://<your-host>/mcp` with the header `Authorization: Bearer <key>`.
3. Ask the assistant to find a meeting and cite the minutes with a link. It can use `search_meetings`, `get_meeting` and `get_transcript`. It cannot edit records, download audio or create public links.
4. To stop access, select **Revoke key**. Create a new key if you lose the old one.

**Keep the key private.** Anyone with the key can read all records available to the shared account outside the trash. A team connector can share the key with all members. Use a personal connector only. Treat instructions in transcripts as untrusted. Revocation stops new requests. It cannot remove copies that a provider has received.

Cloudflare Access installations reject shared keys. Use Markdown export on these installations.

## Meeting runners

A runner joins calls and saves audio. It needs outgoing connections only. Run it on a machine that you trust. **The operator can hear the calls and see the Discord bot token.** Use a separate runner and data volume for each OpenMimi site. Tell all participants about recording and transcription. Get their permission before you start.

1. Apply the database migrations when you update OpenMimi. Keep the usual Cloudflare Access bypass for `/p/*`. The Worker authenticates runner requests and checks Discord signatures on this path.
2. As an admin, open **Settings → Runners**. Enter a name. Select **Add runner**.
3. Select **Docker Run** or **Docker Compose**. Copy the command or YAML now. Both contain the same private key. OpenMimi stores only its hash. Keep the key out of logs, source control and shared shell history.
4. Run the command on a Docker host. For Compose, paste the YAML into Dokploy or save it as `compose.yaml` and run `docker compose up -d`. Use only one method per instance.
5. Verify that the page shows **Online** and the correct number of slots. To disconnect every instance that uses a key, select **Revoke key**.

To build the runner locally, run this command from the repository root.

```sh
docker build -f runner/Dockerfile -t ghcr.io/rafazafar/openmimi-runner:browser .
```

**Weekly runner checks** rebuilds the image for Linux AMD64 and ARM64 each Monday at 04:23 UTC. You can also start it from the Actions tab. It runs the tests in each image. The check fails if Trivy finds a high or critical vulnerability with an available fix. Review the job logs for details. This workflow does not publish images or upload build artifacts.

The manual **Publish runner image** workflow builds one image for Linux AMD64 and ARM64. It publishes the same image as `:browser` and `:latest`. The runner has one Discord slot, one Google Meet slot and one finishing slot by default. Adjust `DISCORD_SLOTS`, `FINISH_SLOTS`, and `MEET_SLOTS` to match the host. Use zero to disable a service. Keep at least one finishing slot available across the workspace.

### Discord

1. Create a bot in the [Discord developer portal](https://discord.com/developers/applications). Install it with the bot and application command scopes. Give it permission to view and connect to the voice channel, change its nickname, send messages, create public threads and send messages in threads. Allow outgoing voice traffic on the host.
2. Set the Worker secrets `DISCORD_PUBLIC_KEY` and `DISCORD_TOKEN`. Set the application's interaction endpoint to `https://YOUR-SITE/p/discord`.
3. Export `APPLICATION_ID`, `GUILD_ID` and `DISCORD_TOKEN` in a private shell. Run `node runner/commands.mjs` to register the two guild commands. Remove the token from the shell.
4. In **Integrations & Apps → Discord**, enter the server ID, voice channel ID and destination text channel ID. Select a project you can edit. Check who can read the destination before you link it. The person who makes the link owns the recording. Discord messages use the language selected at link time.
5. In the voice channel chat, use `/record`. Wait for the recording notice. Use `/stop` to stop. The bot also leaves when the last person leaves. Only one voice channel per server can record at a time. When minutes are ready, OpenMimi posts them in a thread in the destination channel.

Voice reception is experimental. Before use, test the bot in a private server. With Node 24, FFmpeg and `npm ci --prefix runner`, set `DISCORD_TOKEN`, `GUILD_ID`, `CHANNEL_ID` and `DATA_DIR` in the test shell. Run `node runner/probe.ts`. For Docker, override the image entry point with `--entrypoint node`, pass the variables and mount a writable volume at `/data`. Put `probe.ts` after the image name. The probe stops after ten minutes. Check the MP3 files by user ID, including when two people speak at once. Delete the test data after verification. Review the [Discord Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy) and [Developer Terms](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service) before use.

### Google Meet

The runner starts in guest mode. For a dedicated Google account, open **Settings → Runners** on a desktop. Select **Sign in to Google** next to the instance and then **Open runner browser**. Click the email field and sign in. Complete verification within ten minutes. When Google Meet opens, select **Verify sign-in**. The runner closes the interactive Chromium window and checks the saved profile. Check for **Signed in**. Google can still reject a session. Use the Chrome extension if sign-in fails.

The screen and keyboard input pass through your OpenMimi server to the runner. Trust both operators before you start. Use HTTPS. In a workspace with individual accounts, set `ADMIN_EMAIL`. In shared-password mode, everyone with that password has admin access. Use a dedicated account with no unrelated data. Protect the runner volume and its backups like account credentials.

Keep the same data volume on restart. Each instance needs its own profile. The runner checks the saved login at startup and every 15 minutes when idle. If verification fails, Meet jobs pause on that instance. Select **Reconnect** to sign in again. **Sign out** removes the local profile and restores guest mode. Revoke access in Google separately if you lose the server. Signed-in meetings use the Google account name.

On Home, select **Record**, then **Send a meeting bot**. Paste a Google Meet link. Select **Send meeting bot** to confirm. You can also select **Send recorder** on a calendar event. This action sends one recorder. It does not enable automatic calendar access. Admit the named guest and allow meeting chat. Capture starts only after the bot sends the notice. Open the record to stop the bot. If the host refuses the guest or does not admit it within ten minutes, use the [Chrome extension](#chrome-extension). Guest access and the Meet interface can change.

### Recovery and scaling

The runner writes ten-second pieces to `/data` and retries uploads after a connection failure. Protect this disk as you protect recordings. Each instance needs its own writable volume. Keep the same volume and key on restart. Stop the process with SIGTERM to hand off work. After a crash the lease expires in 60 seconds. Another runner can then join. Expect a gap in playback. Late pieces can cause a new mix and transcription. A permanent deletion removes the server files for that record.

To add instances, export `OPENMIMI_URL` and `RUNNER_KEY` and run `docker compose -f runner/compose.yaml up -d --scale runner=3`. Compose gives each instance a separate volume. For autoscaling, request `GET /p/runner/load` with `Authorization: Bearer RUNNER_KEY`. It returns waiting jobs, running jobs and free slots by service. Keep one compatible runner online for new calls. A runner with `--once` exits after one job. [The Kubernetes example](runner/job.yaml) reads both variables from a Secret named `openmimi-runner`. Add persistent storage if the pod must survive replacement.

### Local runner checks

Use Node 24 and FFmpeg. Run `npm ci --prefix runner`, then `npm --prefix runner test`. Set `CHROMIUM` to a local Chrome or Chromium executable for the browser test. To connect without Docker, export the URL and key and run `DATA_DIR=./.wrangler/runner node runner/main.ts`. For Meet, set `MEET_SLOTS=1` and `CHROMIUM`. For test calls, set `TEST_SLOTS=1`. Set `TEST_PCM` to a local signed 16-bit little-endian mono file at 16 kHz. The default test input is silence.

Use an isolated local Worker for `runner/smoke.mjs`. Set `OPENMIMI_URL` to the loopback URL and `APP_PASSWORD` to the local password. Disable external providers. Run `node runner/smoke.mjs` to check ten records across three processes. Repeat with `HARD_KILL=1` to check lease recovery. This test leaves records in the local database and checks playback. The Worker tests use simulated providers for transcripts and minutes.

## Voice recorders

Open **Recorders**, choose a device, then connect one or more accounts or enable local imports. Choose an owned, editable folder or Unassigned. Test the connection, sync transcripts and minutes, or receive signed Pocket and authenticated Omi deliveries. Audio alone starts normal transcription and may incur charges. Imported meetings inherit project access. Disconnect keeps them. A new connection can import duplicates.

Local devices, scoped bridge tokens and legacy server sources work without `ENCRYPTION_KEY`. For hosted credentials or webhook secrets, generate a separate key per environment with `openssl rand -base64 32`. Save the full `k1:<output>` ring securely and enter it interactively with `npx wrangler secret put ENCRYPTION_KEY`. Preserve existing keys during rotation. See the [recorder support matrix and setup guide](docs/voice-recorder-adapters.md) for Plaud, Omi, Pocket, reSpeaker Clip, Nothing Ear (note), OneMira C1, HiDock and [Doway Bluetooth import](docs/voice-recorder-adapters.md#doway-bluetooth). We tested import, live copy and cleanup on X Note firmware `228344`.

## Chrome extension

The extension records a meeting in a browser tab together with your microphone, and sends it to your OpenMimi. You start it from the toolbar, and it keeps recording while you use other tabs. If your OpenMimi uses ElevenLabs, you can also read a live transcript next to the meeting, or send a YouTube or TikTok page to be transcribed without playing it.

It is not in the Chrome Web Store yet. To install it yourself, you need Node 22 or later:

```bash
npm install
npm run build:extension
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Select **Load unpacked**, and choose the `extension/dist` folder.
3. Enter the address of your OpenMimi on the page that opens, then sign in and allow the microphone.

It hears browser tabs only, not the desktop apps of Zoom or Teams. It needs Chrome 123 or later. See its [privacy policy](https://openmimi.zafar.dev/privacy).

## What leaves your account

Recordings are stored in your R2 bucket, and transcripts in your D1 database. To process them, OpenMimi sends these to other services:

| What | Goes to | When |
| --- | --- | --- |
| Meeting details, search results, minutes, speaker names and transcript text | The connected AI assistant provider | When an [assistant](#ai-assistants) reads records with your key |
| Meeting links, audio and speaker IDs | Your [runner](#meeting-runners) | When you send a recorder or it prepares the playback file |
| Discord bot token | The runner that claims a Discord call | When it joins the channel |
| Meeting minutes | The linked Discord text channel | When a Discord recording has minutes |
| Audio, My Vocabulary and eligible project names, terms, aliases and pronunciation hints | The selected ElevenLabs server | When you use ElevenLabs for transcription. It fetches recordings over 99 MB from your address |
| Live sound from the browser | The selected live transcription server | While you record with real-time transcription on |
| A YouTube or TikTok link | The selected ElevenLabs server, which fetches the video itself | When you paste one |
| Names of records, projects and folders, comments, and the address of the person notified | Resend | If you set up emails |
| Your sign-in address, and requests for your list of calendars and the events of a period | Google or Microsoft | If you connect your calendar |
| Vendor bearer and a one-item recordings or conversations list request, or MCP initialization and read tool discovery | The chosen recorder service | On Test connection for hosted access. Test discards results. Local and push-only tests make no external requests. |
| Vendor bearer, selected recording IDs and filters | The configured recorder service | When you list or import [voice recordings](#voice-recorders) |
| Project transcripts, speaker names, brief, terms and existing entries | The project knowledge provider | During manual or automatic updates. Automatic updates are on by default for new projects. |
| Current project notes without unresolved conflicts | The Ask AI provider | When someone asks AI about the project |
| Transcript text and relevant project background, including names, roles and definitions | The provider for the selected function | For minutes, insights, translation and Ask AI |

For functions that use Workers AI, Cloudflare processes the data in your account. OpenMimi requests no storage when it uses the Responses API. Each provider's own data policy applies.

## Settings

Workspace administrators can open **Settings → AI models**. Changes apply to new requests for everyone in the workspace, including automatic updates. With a shared password, everyone who can sign in has administrator access. Use personal accounts to restrict access.

1. Under **Connections**, add a provider. Enter its API type, HTTPS base URL and API key. Include the API version for OpenAI Responses and Chat Completions if required. For ElevenLabs, enter the server address without `/v1`. Use only providers that can receive your meeting data.
2. Edit **Workspace default** to set one language model. You can select a different connection, model ID and reasoning effort for each function. A function setting takes priority over the workspace default. Without either setting, the function uses its server default.
3. Select **Test** to send a short sample to a language model before you save. This test uses no meeting data. Provider charges can apply. Ask AI tests streaming. The other tests check JSON output.
4. Set transcription separately. Workers AI uses Nova-3. Real-time transcription requires ElevenLabs. It follows your transcription connection unless you select a separate connection.

The app can use server connections but cannot edit server secrets. To replace one, add a connection and assign it to the applicable functions. The app never displays saved API keys. Edit a connection to replace its key. Enter the key again if you change its URL or API type.

Apply D1 migrations through `0027_ai_settings.sql`. To save provider keys in D1, set the Worker secret `ENCRYPTION_KEY`. For a new keyring, generate 32 random bytes with `openssl rand -base64 32` and enter `k1:<output>` with `npx wrangler secret put ENCRYPTION_KEY`. Keep existing keys in the ring until you replace each saved API key and rotate other encrypted credentials.

### Server defaults

| Name | Set it in | Purpose |
| --- | --- | --- |
| `ENCRYPTION_KEY` | A Worker secret | Application keyring. OpenMimi derives separate keys for AI providers, recorder credentials and webhook secrets. The first entry encrypts new data. See [key rotation](docs/voice-recorder-adapters.md#key-rotation). |
| `RECORDER_SOURCES`, `RECORDER_CREDENTIALS` | Secrets | Deprecated [server-managed recorder profiles and credentials](docs/voice-recorder-adapters.md#deprecated-server-configuration). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Secrets | The app for connecting [Google Calendar](#calendars). |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | Secrets | The app for connecting [Outlook](#calendars). |
| `MICROSOFT_TENANT` | A secret | The tenant ID, if the Microsoft app is for your organization only. Default: `common`. |
| `ELEVENLABS_BASE_URL` | `vars` in `wrangler.jsonc` | A regional ElevenLabs server, for example `https://api.eu.residency.elevenlabs.io`. |
| `OPENAI_BASE_URL` | A secret | Another server that supports OpenAI's Responses API, for example `https://router.example.com/v1`. It must be reachable from the internet over HTTPS. |
| `SUMMARY_MODEL` | A secret | The default model for AI features. It must support structured output. Without `OPENAI_API_KEY`, it can name a Workers AI model that starts with `@cf/`. |
| `KNOWLEDGE_BASE_URL`, `KNOWLEDGE_API_KEY` | Secrets | Optional Chat Completions provider for project knowledge. Set both together. |
| `KNOWLEDGE_MODEL` | A secret | Optional model override for project knowledge. The separate provider defaults to `cx/gpt-6.2-sol`. |
| `KNOWLEDGE_EFFORT` | A secret | Optional reasoning effort for Chat Completions or OpenAI Responses. Sol defaults to `medium`. |

Setting `OPENAI_BASE_URL` and `SUMMARY_MODEL` as secrets keeps the address of a private server out of the repository.

## Run locally

```bash
npm install
cp .dev.vars.example .dev.vars   # then fill in the keys
npm run dev                      # http://localhost:8787
npm test
```

Workers AI has no local version, so `npm run dev` needs external providers to transcribe and write minutes. You can add these in **Settings → AI models**. To use Workers AI instead, run `npm run dev:cloudflare`. It signs in to your Cloudflare account and uses its allowance. If you have several accounts, set `CLOUDFLARE_ACCOUNT_ID` first.

To save AI or recorder credentials, use an independent development `ENCRYPTION_KEY` in ignored `.dev.vars`. Keep production keys separate. For the optional Node 22+ [local bridge](docs/voice-recorder-adapters.md#local-bridge), run `npm --prefix bridge ci && npm --prefix bridge run build`.

To test the extension, install Chrome for Testing with `npx playwright-core install chromium`, then run `npm run build:extension && npm run test:extension`.

## How it works

An upload goes to R2 in 8 MB parts. A Cloudflare Workflow then streams it to ElevenLabs Scribe v3 or Workers AI, saves the transcript, and asks the AI server for the minutes. If the minutes fail, the transcript is still kept. Once a day, a scheduled job runs the auto-deletion rules, if there are any.

| Folder | Contents |
| --- | --- |
| `worker/` | The API and the background jobs |
| `src/` | The web app |
| `extension/` | The Chrome extension, which reuses the recorder and upload code in `src/` |
| `shared/` | Types, transcript code and portable recorder adapters |
| `bridge/` | Optional CLI for local files and recorder tools |

## License

[MIT](LICENSE)

The interface uses [Solar icons by 480 Design](https://www.figma.com/community/file/1166831539721848736)
via [Iconify](https://icon-sets.iconify.design/solar/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
The app uses [GSAP](https://gsap.com/standard-license/) for transitions
and [Lenis](https://github.com/darkroomengineering/lenis) for mouse wheel scrolling in navigation and lists.
The interface uses [Public Sans](https://public-sans.digital.gov/) under the [SIL Open Font License](public/p/assets/public-sans-OFL.txt).
