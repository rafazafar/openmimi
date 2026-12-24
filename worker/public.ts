import { type Context, Hono } from "hono";
import { getSignedCookie, setSignedCookie } from "hono/cookie";
import { readLink } from "../shared/links";
import { readSummary } from "../shared/minutes";
import { LINK_DAYS, type PublicLink, type SharedRecord } from "../shared/sharing";
import { oneMeeting, reach } from "./access";
import { ownerOf, passwordMatches } from "./auth";
import { audioKey, getSegments, getSpeakers } from "./db";
import { log } from "./events";
import { type App, bad, json, sendRecording, text } from "./http";
import { getWorkspace } from "./workspace";

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""), random = (bytes: number) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
async function hash(password: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return `${salt}:${hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 100_000 }, key, 256))}`;
}

/* ---------- making a link, for people who are signed in ---------- */
type LinkRow = { token: string; transcript: number; notes: number; media: number; expiresAt: number | null; locked: number };
const tidy = (r: LinkRow | null): PublicLink | null => r && { path: `/p/${r.token}`, transcript: r.transcript === 1, notes: r.notes === 1, media: r.media === 1, expiresAt: r.expiresAt, locked: r.locked === 1 };
const find = (db: D1Database, id: string) => db.prepare("SELECT token, transcript, notes, media, expires_at AS expiresAt, password IS NOT NULL AS locked FROM public_links WHERE meeting_id = ?").bind(id).first<LinkRow>();

export const publicLinks = new Hono<App>();
/** Showing a record to the whole internet is for its owner to decide, or for any editor when it has none. */
publicLinks.use("/meetings/:id/public", async (c, next) => {
  const m = await oneMeeting(c.env.DB, await reach(c.env.DB, c.var.user), c.req.param("id"));
  if (!m || m.deletedAt) throw bad("This meeting does not exist.", 404);
  if (m.ownerId ? m.ownerId !== ownerOf(c.var.user) : m.level < 2) throw bad("Only the owner can share this publicly.", 403);
  await next();
});
publicLinks.get("/meetings/:id/public", async (c) => c.json(tidy(await find(c.env.DB, c.req.param("id")))));
/** Makes the link, or changes the one there is. What is left out stays as it was, and so does the address until the link is removed. */
publicLinks.put("/meetings/:id/public", async (c) => {
  const b = await json(c), id = c.req.param("id"), { DB } = c.env, now = Date.now();
  const flag = (v: unknown) => { if (v === undefined) return null; if (typeof v !== "boolean") throw bad("Unknown setting."); return Number(v); };
  const parts = await DB.prepare(`SELECT EXISTS (SELECT 1 FROM segments WHERE meeting_id=m.id) AS transcript, summary IS NOT NULL AS notes, size > 0 AS media
    FROM meetings m JOIN recorder_items r ON r.meeting_id=m.id WHERE m.id=?`).bind(id).first<{ transcript: number; notes: number; media: number }>();
  const transcript = parts?.transcript === 0 ? 0 : flag(b.transcript), notes = parts?.notes === 0 ? 0 : flag(b.notes), media = parts?.media === 0 ? 0 : flag(b.media);
  if (!(b.days === undefined || b.days === null || (LINK_DAYS as readonly unknown[]).includes(b.days))) throw bad("Unknown setting.");
  if (!(await getWorkspace(DB)).publicLinks) throw bad("Public links are turned off for this workspace.", 403);
  const password = b.password == null ? null : await hash(text(b.password, "Password", 100), random(16));
  const had = await find(DB, id), saved = await DB.prepare(`INSERT INTO public_links (token, meeting_id, transcript, notes, media, expires_at, password, created_by, created_at) SELECT ?1, ?2, COALESCE(?3, 1), COALESCE(?4, 1), COALESCE(?5, 1), ?6, ?7, ?8, ?9 WHERE COALESCE(?3, 1) + COALESCE(?4, 1) > 0
    ON CONFLICT (meeting_id) DO UPDATE SET transcript = COALESCE(?3, transcript), notes = COALESCE(?4, notes), media = COALESCE(?5, media), expires_at = iif(?10, ?6, expires_at), password = iif(?11, ?7, password) WHERE COALESCE(?3, transcript) + COALESCE(?4, notes) > 0`)
    .bind(random(20), id, transcript, notes, media, typeof b.days === "number" ? now + b.days * 86_400_000 : null, password, ownerOf(c.var.user), now, Number(b.days !== undefined), Number(b.password !== undefined)).run();
  if (!saved.meta.changes) throw bad("Share the transcript, the minutes or both.");
  await log(DB, c.var.user, { action: "link", state: had ? "changed" : "made" }, { kind: "meeting", id });
  return c.json(tidy(await find(DB, id)));
});
publicLinks.delete("/meetings/:id/public", async (c) => {
  const id = c.req.param("id"), { meta } = await c.env.DB.prepare("DELETE FROM public_links WHERE meeting_id = ?").bind(id).run();
  if (meta.changes) await log(c.env.DB, c.var.user, { action: "link", state: "removed" }, { kind: "meeting", id });
  return c.body(null, 204);
});

/* ---------- opening it, for anyone ---------- */
type Public = { Bindings: Env };
type Open = { timed: number | null; id: string; name: string; summary: string | null; createdAt: number; duration: number | null; contentType: string; size: number; link: string | null; transcript: number; notes: number; media: number; password: string | null };
async function open(db: D1Database, token: string): Promise<Open | null> {
  if (!(await getWorkspace(db)).publicLinks) return null;
  return db.prepare(`SELECT m.id, (SELECT timed FROM recorder_items WHERE meeting_id=m.id) AS timed, COALESCE(m.title, m.summary->>'title', m.filename) AS name, m.summary, m.created_at AS createdAt, m.duration, m.content_type AS contentType, m.size, m.source_url AS link, p.transcript, p.notes, p.media, p.password
    FROM public_links p JOIN meetings m ON m.id = p.meeting_id WHERE p.token = ? AND (p.expires_at IS NULL OR p.expires_at > ?) AND m.deleted_at IS NULL AND m.status IN ('ready', 'summarizing')`).bind(token, Date.now()).first<Open>();
}
const DAY = 86_400, COOKIE = "openmimi-link";
/** Signed with the stored password, so changing it shuts out everyone who used the old one. */
const unlocked = async (c: Context<Public>, m: Open) => !m.password || Number(await getSignedCookie(c, `${c.req.param("token")}/${m.password}`, COOKIE)) > Date.now();
const gone = () => bad("This link is not available.", 404);

/** Everything under /p opens without signing in, so nothing here may show more than what the owner of one record chose to share. The one exception is a recording that is being transcribed. */
export const publicPages = new Hono<Public>();
publicPages.use(async (c, next) => {
  await next();
  c.header("referrer-policy", "no-referrer"); c.header("x-robots-tag", "noindex, nofollow"); c.header("x-content-type-options", "nosniff"); c.header("cache-control", "private, no-store");
});
/** The app itself, which shows the shared record at this address. */
publicPages.get("/:token", async (c) => {
  const m = await open(c.env.DB, c.req.param("token")), title = m && !m.password ? m.name : "OpenMimi", page = await c.env.ASSETS.fetch(new Request(new URL("/", c.req.url)));
  const drop = { element: (e: Element) => { e.remove(); } };
  const out = new HTMLRewriter().on("title", { element: (e) => { e.setInnerContent(title); } }).on("link[rel=manifest], link[rel=apple-touch-icon]", drop).on("link[rel=icon]", { element: (e) => { e.setAttribute("href", "/p/assets/icon.svg"); } })
    .on("head", { element: (e) => { e.append(`<meta property="og:title" content="${title.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}">`, { html: true }); } }).transform(page);
  return new Response(out.body, { status: m ? 200 : 404, headers: {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; connect-src 'self'; frame-src https://www.youtube-nocookie.com https://www.tiktok.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  } });
});
/** Where ElevenLabs fetches a recording that is too large to send. The run's id is random, never shown to anyone, and opens nothing once the run has ended, even if it crashed. */
publicPages.get("/recording/:id/:run", async (c) => {
  const { id, run } = c.req.param();
  if (!(await c.env.DB.prepare("SELECT 1 FROM meetings WHERE id = ? AND run_id = ? AND status = 'transcribing'").bind(id, run).first())) throw gone();
  const state = await c.env.PROCESS.get(run).then((i) => i.status()).catch(() => null);
  if (state?.status !== "running") throw gone();
  return sendRecording(c.env, audioKey(id), c.req.raw.headers);
});
publicPages.get("/:token/data", async (c) => {
  const { DB } = c.env, m = await open(DB, c.req.param("token"));
  if (!m) throw gone();
  if (!(await unlocked(c, m))) return c.json<SharedRecord>({ locked: true });
  await log(DB, null, { action: "visit" }, { kind: "meeting", id: m.id });
  const link = m.media && !m.size && m.link ? readLink(m.link) : null, summary = m.notes ? readSummary(m.summary) : null;
  const [segments, speakers, space] = await Promise.all([m.transcript ? getSegments(DB, m.id) : [], m.transcript ? getSpeakers(DB, m.id) : {}, getWorkspace(DB)]);
  return c.json<SharedRecord>({
    locked: false, ...(m.timed === 0 ? { timed: false } : {}), name: m.name, by: space.name, createdAt: m.createdAt, duration: m.duration, contentType: m.contentType, transcript: m.transcript === 1, notes: m.notes === 1, segments, speakers, summary,
    stored: m.media === 1 && m.size > 0, embed: link && link.kind !== "file" && link.video ? { site: link.kind, video: link.video } : null,
  });
});
publicPages.post("/:token/unlock", async (c) => {
  if (!c.req.header("x-requested-with")) throw bad("Missing X-Requested-With header.");
  const token = c.req.param("token"), { success } = await c.env.LOGIN_LIMIT.limit({ key: `link/${token}/${c.req.header("cf-connecting-ip") ?? "local"}` });
  if (!success) throw bad("Too many attempts. Wait a minute and try again.", 429);
  const m = await open(c.env.DB, token), given = text((await json(c)).password, "Password", 100);
  if (!m) throw gone();
  if (m.password) {
    if (!(await passwordMatches(await hash(given, m.password.split(":")[0]!), m.password))) throw bad("That password is not right.", 401);
    await setSignedCookie(c, COOKIE, String(Date.now() + DAY * 1000), `${token}/${m.password}`, { httpOnly: true, sameSite: "Strict", secure: new URL(c.req.url).protocol === "https:", path: `/p/${token}`, maxAge: DAY });
  }
  return c.body(null, 204);
});
publicPages.get("/:token/media", async (c) => {
  const m = await open(c.env.DB, c.req.param("token"));
  if (!m?.media || !m.size || !(await unlocked(c, m))) throw gone();
  return sendRecording(c.env, audioKey(m.id), c.req.raw.headers);
});
