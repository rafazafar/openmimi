// Standalone Discord reception check. No Worker, upload or provider call.
import { appendFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { discord } from "./discord.ts";
import { encode } from "./audio.ts";
const { DISCORD_TOKEN, GUILD_ID, CHANNEL_ID, DATA_DIR = "/data" } = process.env;
if (!DISCORD_TOKEN || !GUILD_ID || !CHANNEL_ID) throw Error("Set DISCORD_TOKEN, GUILD_ID and CHANNEL_ID");
mkdirSync(DATA_DIR, { recursive: true });
const dir = mkdtempSync(join(DATA_DIR, "discord-")),
  speakers = new Set<string>();
const controller = new AbortController();
const stop = () => controller.abort();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
const failure = await discord(
  { service: "discord", guild: GUILD_ID, channel: CHANNEL_ID, locale: process.env.LOCALE ?? "en" },
  DISCORD_TOKEN,
  (data, id) => {
    if (!id) return;
    speakers.add(id);
    appendFileSync(join(dir, id + ".pcm"), data, { mode: 0o600 });
  },
  controller.signal,
  () => {
    console.log("Recording", dir);
    setTimeout(stop, 600000).unref();
  },
  true,
);
for (const id of speakers) await encode(join(dir, id + ".pcm"), join(dir, id + ".mp3"));
if (failure || !speakers.size) throw Error(failure ?? "No audio received.");
console.log("Speaker files:", speakers.size);
