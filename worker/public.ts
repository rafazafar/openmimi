import { Hono } from "hono";
import { html, raw } from "hono/html";
import { readSummary } from "../shared/minutes";
import { clock, ENGLISH, speakerName } from "../shared/transcript";
import { LINK_DAYS, type PublicLink } from "../shared/types";
import { oneMeeting, reach } from "./access";
import { ownerOf } from "./auth";
import { audioKey, getSegments, getSpeakers } from "./db";
import { type App, bad, json, sendRecording } from "./http";
import { getWorkspace } from "./workspace";

/* ---------- making a link, for people who are signed in ---------- */
type LinkRow = { token: string; media: number; expiresAt: number | null };
const tidy = (r: LinkRow | null): PublicLink | null => r && { path: `/p/${r.token}`, media: r.media === 1, expiresAt: r.expiresAt };
const find = (db: D1Database, id: string) => db.prepare("SELECT token, media, expires_at AS expiresAt FROM public_links WHERE meeting_id = ?").bind(id).first<LinkRow>();

export const publicLinks = new Hono<App>();
/** Showing a record to the whole internet is for its owner to decide, or for any editor when it has none. */
publicLinks.use("/meetings/:id/public", async (c, next) => {
  const m = await oneMeeting(c.env.DB, await reach(c.env.DB, c.var.user), c.req.param("id"));
  if (!m || m.deletedAt) throw bad("This meeting does not exist.", 404);
  if (m.ownerId ? m.ownerId !== ownerOf(c.var.user) : m.level < 2) throw bad("Only the owner can share this publicly.", 403);
  await next();
});
publicLinks.get("/meetings/:id/public", async (c) => c.json(tidy(await find(c.env.DB, c.req.param("id")))));
/** Makes the link, or changes the one there is. Its address stays the same until it is removed, and so does its expiry when `days` is left out. */
publicLinks.put("/meetings/:id/public", async (c) => {
  const { media, days } = await json(c), id = c.req.param("id"), { DB } = c.env, now = Date.now();
  if (typeof media !== "boolean" || !(days === undefined || days === null || (LINK_DAYS as readonly unknown[]).includes(days))) throw bad("Unknown setting.");
  if (!(await getWorkspace(DB)).publicLinks) throw bad("Public links are turned off for this workspace.", 403);
  const token = [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await DB.prepare("INSERT INTO public_links (token, meeting_id, media, expires_at, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (meeting_id) DO UPDATE SET media = excluded.media, expires_at = iif(?7, excluded.expires_at, expires_at)")
    .bind(token, id, Number(media), typeof days !== "number" ? null : now + days * 86_400_000, ownerOf(c.var.user), now, Number(days !== undefined)).run();
  return c.json(tidy(await find(DB, id)));
});
publicLinks.delete("/meetings/:id/public", async (c) => { await c.env.DB.prepare("DELETE FROM public_links WHERE meeting_id = ?").bind(c.req.param("id")).run(); return c.body(null, 204); });

/* ---------- opening it, for anyone ---------- */
type Open = { id: string; name: string; summary: string | null; createdAt: number; contentType: string; size: number; media: number };
async function open(db: D1Database, token: string): Promise<Open | null> {
  if (!(await getWorkspace(db)).publicLinks) return null;
  return db.prepare(`SELECT m.id, COALESCE(m.title, m.summary->>'title', m.filename) AS name, m.summary, m.created_at AS createdAt, m.content_type AS contentType, m.size, p.media
    FROM public_links p JOIN meetings m ON m.id = p.meeting_id WHERE p.token = ? AND (p.expires_at IS NULL OR p.expires_at > ?) AND m.deleted_at IS NULL AND m.status IN ('ready', 'summarizing')`).bind(token, Date.now()).first<Open>();
}
const STYLE = `:root{color-scheme:light dark;font:15px/1.7 -apple-system,system-ui,"Segoe UI",Roboto,"Hiragino Sans","Noto Sans JP",sans-serif;color:light-dark(#05080d,#eceef1);background:light-dark(#fff,#181b20)}
*{box-sizing:border-box}body{max-width:760px;margin:0 auto;padding:40px 20px 80px;overflow-wrap:anywhere}h1,h2,h3{font-weight:500;line-height:1.4}h1{margin:0;font-size:26px}h2{margin:40px 0 12px;padding-bottom:8px;border-bottom:1px solid light-dark(#e0e2e5,#383f48);font-size:18px}h3{margin:24px 0 6px;font-size:15px}
p{margin:6px 0}ul{margin:6px 0;padding-left:22px}ul.todo{padding-left:4px;list-style:none}.muted,time{color:light-dark(#69727c,#98a1ab);font-size:13px}audio,video{display:block;width:100%;margin-top:24px}video{border-radius:8px}.line{margin:18px 0}.line b{font-weight:500;margin-right:8px}
button{padding:0;border:0;background:none;color:light-dark(#1f6fd6,#6fb0ff);font:inherit;font-size:13px;cursor:pointer}:focus-visible{outline:2px solid;outline-offset:2px}`;
const SCRIPT = `const p=document.querySelector("audio,video");document.addEventListener("click",(e)=>{const b=e.target.closest("button[data-at]");if(b&&p){p.currentTime=Number(b.dataset.at);p.play()}})`;

/** Everything under /p opens without signing in, so nothing here may show more than one shared record. */
export const publicPages = new Hono<{ Bindings: Env }>();
publicPages.use(async (c, next) => {
  await next();
  c.header("referrer-policy", "no-referrer"); c.header("x-robots-tag", "noindex, nofollow"); c.header("x-content-type-options", "nosniff"); c.header("cache-control", "private, no-store");
});
publicPages.get("/:token", async (c) => {
  const m = await open(c.env.DB, c.req.param("token")), ja = /^ja\b/i.test(c.req.header("accept-language") ?? ""), t = (en: string, jp: string) => (ja ? jp : en), nonce = crypto.randomUUID();
  c.header("content-security-policy", `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  const page = (title: string, body: unknown) => html`<!doctype html><html lang="${ja ? "ja" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style nonce="${nonce}">${raw(STYLE)}</style></head><body>${body}</body></html>`;
  if (!m) return c.html(page(t("Link not available", "リンクを開けません"), html`<h1>${t("This link is not available", "このリンクは開けません")}</h1><p class="muted">${t("It may have expired or been turned off. Ask the person who sent it for a new one.", "期限切れか、無効になっている可能性があります。送信者に新しいリンクを依頼してください。")}</p>`), 404);
  const [segments, names] = await Promise.all([getSegments(c.env.DB, m.id), getSpeakers(c.env.DB, m.id)]), s = readSummary(m.summary), plays = m.media === 1 && m.size > 0, src = `/p/${c.req.param("token")}/media`;
  const words = ja ? { ...ENGLISH, speaker: (n: number) => `話者${n}` } : ENGLISH, at = (sec: number) => (plays ? html`<button type="button" data-at="${sec}">${clock(sec)}</button>` : html`<time>${clock(sec)}</time>`);
  return c.html(page(m.name, html`<h1>${m.name}</h1><p class="muted">${new Date(m.createdAt).toLocaleDateString(ja ? "ja-JP" : "en-US", { dateStyle: "long", timeZone: "Asia/Tokyo" })}</p>
    ${plays ? (m.contentType.startsWith("video/") ? html`<video controls preload="metadata" src="${src}"></video>` : html`<audio controls preload="metadata" src="${src}"></audio>`) : ""}
    ${s ? html`<h2>${t("Minutes", "議事録")}</h2>${s.sections.map((x) => html`${x.heading ? html`<h3>${x.heading}</h3>` : ""}${x.blocks.map((b) => (b.kind === "text" ? html`<p>${b.text}</p>` : html`<ul class="${b.kind}"><li>${b.kind === "todo" ? (b.done ? "☑ " : "☐ ") : ""}${b.text}</li></ul>`))}`)}` : ""}
    <h2>${t("Transcript", "文字起こし")}</h2>${segments.map((x) => html`<div class="line"><b>${speakerName(names, x.speaker, words)}</b>${at(x.start)}<p>${x.text}</p></div>`)}
    ${plays ? html`<script nonce="${nonce}">${raw(SCRIPT)}</script>` : ""}`));
});
publicPages.get("/:token/media", async (c) => {
  const m = await open(c.env.DB, c.req.param("token"));
  return m?.media && m.size > 0 ? sendRecording(c.env, audioKey(m.id), c.req.raw.headers) : c.text("Not found.", 404);
});
