import * as repo from "./repositories/discord";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { summaryText } from "../shared/minutes";
import { readMinutes } from "./savedMinutes";
import { adminOnly, bad, json, type App } from "./http";
import { folderLevel, reach } from "./access";
import { enqueue, stop } from "./jobs";
import type { User } from "./auth";

const snowflake = (id: unknown) => typeof id === "string" && /^\d{16,20}$/.test(id);
type Link = {
  guild: string;
  channel: string;
  destination: string;
  folder: string;
  owner: string;
  locale: string;
};
export const discord = new Hono<App>();
discord.get("/discord", adminOnly, async (c) =>
  c.json({
    configured: !!(c.env.DISCORD_TOKEN && c.env.DISCORD_PUBLIC_KEY),
    links: (await repo.links(c.env.DB).all()).results,
  }),
);
discord.post("/discord", adminOnly, async (c) => {
  const { guild, channel, destination, locale, folder } = await json(c),
    r = await reach(c.env.DB, c.var.user);
  if (!snowflake(guild) || !snowflake(channel) || !snowflake(destination)) throw bad("Invalid Discord ID.");
  if (typeof folder !== "string" || folderLevel(r, folder) !== 2 || r.rows.get(folder)?.parentId !== null)
    throw bad("Choose a project you can edit.", 403);
  await repo
    .saveLink(c.env.DB)
    .bind(guild, channel, destination, folder, c.var.user.id, locale === "ja" ? "ja" : "en")
    .run();
  return c.body(null, 204);
});
discord.delete("/discord/:id", adminOnly, async (c) => {
  await repo.unlink(c.env.DB).bind(c.req.param("id")).run();
  return c.body(null, 204);
});
const bytes = (s: string) => Uint8Array.from(s.match(/../g)!, (p) => parseInt(p, 16));
export const commands = new Hono<App>();
commands.post("/", async (c) => {
  const key = c.env.DISCORD_PUBLIC_KEY,
    ts = c.req.header("x-signature-timestamp") ?? "",
    sig = c.req.header("x-signature-ed25519") ?? "",
    raw = await c.req.text();
  if (
    !key ||
    !/^[a-f0-9]{64}$/i.test(key) ||
    !/^\d+$/.test(ts) ||
    Math.abs(Date.now() / 1000 - Number(ts)) > 300 ||
    !/^[a-f0-9]{128}$/i.test(sig) ||
    !(await crypto.subtle.verify(
      "Ed25519",
      await crypto.subtle.importKey("raw", bytes(key), "Ed25519", false, ["verify"]),
      bytes(sig),
      new TextEncoder().encode(ts + raw),
    ))
  )
    throw bad("Invalid signature.", 401);
  const msg = JSON.parse(raw);
  if (msg.type === 1) return c.json({ type: 1 });
  if (
    msg.type !== 2 ||
    !["record", "stop"].includes(msg.data?.name) ||
    !snowflake(msg.guild_id) ||
    !snowflake(msg.channel_id)
  )
    throw bad("Unknown command.");
  const db = c.env.DB,
    link = await repo.link(db).bind(msg.guild_id, msg.channel_id).first<Link>();
  const reply = (en: string, ja: string) =>
    c.json({
      type: 4,
      data: { content: (link?.locale ?? msg.locale) === "ja" ? ja : en, allowed_mentions: { parse: [] } },
    });
  if (!link) return reply("This voice channel is not linked.", "この音声チャンネルは未連携です。");
  if (msg.data.name === "stop") {
    const job = await repo
      .active(db)
      .bind("discord:" + link.guild, link.channel)
      .first<{ id: string; owner: string }>();
    if (!job) return reply("No active recording.", "録音していません。");
    await stop(c.env, job.id, job.owner);
    return reply("Stopping the recorder.", "録音を停止します。");
  }
  const user = await repo.owner(db).bind(link.owner).first<Omit<User, "settings"> & { settings: string }>();
  if (!user || !c.env.DISCORD_TOKEN)
    return reply("Check the Discord settings.", "Discord の設定を確認してください。");
  try {
    await enqueue(
      c.env,
      { ...user, personal: user.email !== null, admin: false, settings: JSON.parse(user.settings) },
      {
        service: "discord",
        guild: link.guild,
        channel: link.channel,
        locale: link.locale,
        destination: link.destination,
      },
      link.folder,
    );
    return reply(
      "OpenMimi will record this channel. Use /stop to stop.",
      "OpenMimi が録音します。停止するには /stop を使います。",
    );
  } catch (e) {
    if (e instanceof HTTPException && e.status === 409)
      return reply("A recorder is already active in this server.", "このサーバーでは録音中です。");
    if (e instanceof HTTPException && e.status === 503)
      return reply("No runner is available.", "使用できるランナーがありません。");
    return reply("Check the project link.", "プロジェクトの連携を確認してください。");
  }
});

export async function postMinutes(env: Env, id: string) {
  const row = await repo
    .destination(env.DB)
    .bind(id)
    .first<{ thread: string | null; destination: string; locale: string }>();
  if (!row || !env.DISCORD_TOKEN) return;
  const summary = (await readMinutes(env.DB, id))?.summary;
  if (!summary) return;
  async function send(channel: string, route: string, data: object) {
    const res = await fetch("https://discord.com/api/v10/channels/" + channel + "/" + route, {
      method: "POST",
      headers: { authorization: "Bot " + env.DISCORD_TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ ...data, allowed_mentions: { parse: [] } }),
    });
    if (!res.ok) throw new Error("Discord " + res.status);
    return res.json<{ id: string }>();
  }
  const thread =
    row.thread ??
    (
      await send(row.destination, "threads", {
        name: row.locale === "ja" ? "OpenMimi 議事録" : "OpenMimi minutes",
        type: 11,
      })
    ).id;
  if (!row.thread) await repo.setThread(env.DB).bind(thread, id).run();
  const content = summaryText(summary);
  for (let i = 0; i < content.length; i += 1900)
    await send(thread, "messages", {
      content: content.slice(i, i + 1900),
      nonce: id.slice(0, 16) + i,
      enforce_nonce: true,
    });
}
