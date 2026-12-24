import { Client, GatewayIntentBits, ChannelType, Events } from "discord.js";
import { joinVoiceChannel, VoiceConnectionStatus, entersState, EndBehaviorType } from "@discordjs/voice";
import OpusScript from "opusscript";
import { wait, type Sink } from "./audio.ts";
import type { Call, Failure } from "../shared/runner.ts";

export async function discord(
  call: Extract<Call, { service: "discord" }>,
  token: string,
  push: Sink,
  signal: AbortSignal,
  ready: () => void,
  probe = false,
): Promise<Failure | undefined> {
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
  const ja = call.locale === "ja";
  let error: Failure | undefined;
  try {
    const connected = new Promise<void>((resolve) => client.once(Events.ClientReady, () => resolve()));
    await client.login(token);
    await Promise.race([connected, wait(15000)]);
    const channel = client.channels.cache.get(call.channel);
    if (!channel || channel.type !== ChannelType.GuildVoice || channel.guildId !== call.guild)
      return "refused";
    const me = channel.guild.members.me;
    if (!me) return "bad-credentials";
    const name = ja ? "OpenMimi • 録音中" : "OpenMimi • Recording";
    const original = me.nickname;
    if (me.displayName !== name) await me.setNickname(name);
    if ((await channel.guild.members.fetchMe({ force: true })).displayName !== name) return "refused";
    if (signal.aborted) return;
    const voice = joinVoiceChannel({
      channelId: call.channel,
      guildId: call.guild,
      group: call.guild,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: false,
      selfMute: true,
    });
    voice.on("error", () => {
      error = "lost";
    });
    try {
      await entersState(voice, VoiceConnectionStatus.Ready, 20000);
      await channel.send(
        probe
          ? ja
            ? "🔴 OpenMimi が録音テスト中です。停止するにはボットを退出させてください。"
            : "🔴 OpenMimi is recording a test. Disconnect the bot to stop."
          : ja
            ? "🔴 OpenMimi が録音中です。停止するには /stop を使います。"
            : "🔴 OpenMimi is recording. Use /stop to stop.",
      );
      if (signal.aborted) return;
      ready();
      const receiver = voice.receiver;
      const listen = (id: string) => {
        const member = channel.members.get(id);
        if (!member || member.user.bot || receiver.subscriptions.has(id)) return;
        const decoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
        const stream = receiver.subscribe(id, {
          end: { behavior: EndBehaviorType.AfterSilence, duration: 500 },
        });
        stream.on("data", (packet: Buffer) => {
          if (
            signal.aborted ||
            error ||
            channel.guild.members.me?.displayName !== name ||
            channel.guild.members.me?.voice.channelId !== call.channel
          )
            return;
          try {
            push(Buffer.from(decoder.decode(packet)), id, member.displayName);
          } catch {
            error = "lost";
          }
        });
        stream.once("error", () => {
          error = "lost";
        });
        stream.once("close", () => decoder.delete());
      };
      receiver.speaking.on("start", listen);
      receiver.speaking.users.forEach((_, id) => listen(id));
      while (!signal.aborted && !error) {
        if (
          channel.guild.members.me?.displayName !== name ||
          channel.guild.members.me?.voice.channelId !== call.channel ||
          voice.state.status !== VoiceConnectionStatus.Ready
        )
          break;
        if (!channel.members.some((m) => !m.user.bot)) break;
        await wait(500);
      }
      return error;
    } finally {
      if (voice.state.status !== VoiceConnectionStatus.Destroyed) voice.destroy();
      if (channel.guild.members.me?.displayName === name) await me.setNickname(original).catch(() => {});
      await channel.send(ja ? "録音を終了しました。" : "Recording ended.").catch(() => {});
    }
  } catch {
    return client.isReady() ? "refused" : "bad-credentials";
  } finally {
    await client.destroy();
  }
}
