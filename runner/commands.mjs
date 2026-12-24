// Register only OpenMimi commands. Leave any other guild commands intact.
const { DISCORD_TOKEN, APPLICATION_ID, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !APPLICATION_ID || !GUILD_ID)
  throw Error("Set DISCORD_TOKEN, APPLICATION_ID and GUILD_ID");
for (const [name, description, ja] of [
  ["record", "Record this voice channel", "この音声チャンネルを録音します"],
  ["stop", "Stop the recording", "録音を停止します"],
]) {
  const res = await fetch(
    `https://discord.com/api/v10/applications/${APPLICATION_ID}/guilds/${GUILD_ID}/commands`,
    {
      method: "POST",
      headers: { authorization: "Bot " + DISCORD_TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ name, description, description_localizations: { ja } }),
    },
  );
  if (!res.ok) throw Error("Discord " + res.status);
  console.log("Registered /" + name);
}
