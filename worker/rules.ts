import { Hono } from "hono";
import { isWritten } from "../shared/languages";
import { acts, type Flow, matches, MAX_RULE_WORDS, MAX_RULES, type Rule, type Sweep, SWEEP_DAYS } from "../shared/rules";
import { isLanguage, type Language } from "../shared/meetings";
import { folderLevel, oneMeeting, reach } from "./access";
import { hasAi } from "./ai";
import { ownerOf, type User } from "./auth";
import { getSegments } from "./db";
import { forgetOld, log, logTrashed } from "./events";
import { type App, bad, changedOne, json, text } from "./http";
import { claim, deleteForever, needFolder } from "./library";
import { pickTemplate } from "./minutes";
import { startRun } from "./meetings/lifecycle";
import { getTranslations } from "./meetings/translations";
import { startTranslation } from "./words";

type Row = { id: string; name: string; enabled: number; body: string; createdAt: number };
const COLS = "id, name, enabled, body, created_at AS createdAt";
/** Rules made before accounts have no owner and, like such records, belong to everyone. */
const mine = (n: number) => `(owner_id IS ?${n} OR owner_id IS NULL)`;
const tidy = (r: Row): Rule => ({ ...r, enabled: r.enabled === 1, body: JSON.parse(r.body) as Flow | Sweep });

async function readBody(db: D1Database, user: User, v: unknown): Promise<Flow | Sweep> {
  const b = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>, unknown = () => bad("This rule is not complete.");
  const folder = b.folder === null ? null : text(b.folder, "Folder", 80);
  if (folder) needFolder(await reach(db, user), folder, 2);
  if (b.kind === "sweep") {
    if ((b.what !== "records" && b.what !== "trash") || !(SWEEP_DAYS as readonly unknown[]).includes(b.days) || (b.what === "trash" && folder)) throw unknown();
    return { kind: "sweep", what: b.what, days: b.days as number, folder };
  }
  const written = (x: unknown) => { if (x === null) return null; if (!isWritten(x)) throw unknown(); return x; };
  const inside = b.inside === null ? null : text(b.inside, "Folder", 80);
  if (inside) needFolder(await reach(db, user), inside, 2);
  // Moving on from there could send a record around in circles between two rules.
  if (inside && folder) throw unknown();
  if (b.kind !== "flow" || typeof b.minutes !== "boolean" || !Array.isArray(b.words) || b.words.length > MAX_RULE_WORDS || !["any", "audio", "video"].includes(b.media as string) || !(b.spoken === null || isLanguage(b.spoken))) throw unknown();
  const flow: Flow = { kind: "flow", inside, words: b.words.map((w) => text(w, "Word", 100)), media: b.media as Flow["media"], spoken: b.spoken, folder, minutes: b.minutes, template: b.minutes ? await pickTemplate(db, user, b.template) : null, minutesLanguage: b.minutes ? written(b.minutesLanguage) : null, translate: written(b.translate) };
  if (!acts(flow)) throw bad("Choose at least one thing the rule should do.");
  return flow;
}

export const rules = new Hono<App>();
rules.get("/rules", async (c) => c.json((await c.env.DB.prepare(`SELECT ${COLS} FROM rules WHERE ${mine(1)} ORDER BY created_at DESC`).bind(ownerOf(c.var.user)).all<Row>()).results.map(tidy)));
rules.post("/rules", async (c) => {
  const b = await json(c), { DB } = c.env, owner = ownerOf(c.var.user), id = crypto.randomUUID(), name = text(b.name, "Name", 80), body = await readBody(DB, c.var.user, b.body);
  if (b.enabled !== undefined && typeof b.enabled !== "boolean") throw bad("Unknown setting.");
  const { meta } = await DB.prepare("INSERT INTO rules SELECT ?1, ?3, ?7, ?4, ?2, ?5 WHERE (SELECT count(*) FROM rules WHERE owner_id IS ?2) < ?6").bind(id, owner, name, JSON.stringify(body), Date.now(), MAX_RULES, Number(b.enabled !== false)).run();
  if (!meta.changes) throw bad(`There can be at most ${MAX_RULES} rules.`);
  return c.json({ id }, 201);
});
rules.patch("/rules/:id", async (c) => {
  const b = await json(c), { DB } = c.env, name = b.name === undefined ? null : text(b.name, "Name", 80), body = b.body === undefined ? null : JSON.stringify(await readBody(DB, c.var.user, b.body));
  if (b.enabled !== undefined && typeof b.enabled !== "boolean") throw bad("Unknown setting.");
  changedOne(await DB.prepare(`UPDATE rules SET name = COALESCE(?3, name), body = COALESCE(?4, body), enabled = COALESCE(?5, enabled) WHERE id = ?1 AND ${mine(2)}`).bind(c.req.param("id"), ownerOf(c.var.user), name, body, b.enabled === undefined ? null : Number(b.enabled)).run());
  return c.body(null, 204);
});
rules.delete("/rules/:id", async (c) => { changedOne(await c.env.DB.prepare(`DELETE FROM rules WHERE id = ?1 AND ${mine(2)}`).bind(c.req.param("id"), ownerOf(c.var.user)).run()); return c.body(null, 204); });
/** How many records a deletion rule would take right now, so nobody is surprised by it. */
rules.post("/rules/count", async (c) => {
  const b = await json(c), body = await readBody(c.env.DB, c.var.user, b.body);
  if (body.kind !== "sweep") throw bad("This rule is not complete.");
  // A rule from before accounts works on the records from before accounts.
  const known = typeof b.id === "string" ? await c.env.DB.prepare(`SELECT owner_id AS owner FROM rules WHERE id = ?1 AND ${mine(2)}`).bind(b.id, ownerOf(c.var.user)).first<{ owner: string | null }>() : null;
  const [where, ...values] = due(body, known ? known.owner : ownerOf(c.var.user));
  return c.json({ count: await c.env.DB.prepare(`SELECT count(*) AS n FROM meetings m WHERE ${where}`).bind(...values).first<number>("n") });
});

/* ---------- new records, and records that arrive in a folder ---------- */
type Hit = Flow & { owner: string | null };
type Facts = { filename: string; contentType: string; language: Language; owner: string | null; folder: string | null };
const first = <K extends "folder" | "template" | "minutesLanguage">(hits: Hit[], k: K) => hits.find((f) => f[k])?.[k] ?? null;
const spokenText = async (db: D1Database, id: string) => (await getSegments(db, id)).map((s) => s.text).join("\n");
/** The rules watching this folder. Each works only where the person who made it may still edit both the folder and the record. */
async function watching(db: D1Database, id: string, folder: string): Promise<Hit[]> {
  const { results } = await db.prepare("SELECT body, owner_id AS owner FROM rules WHERE enabled AND body->>'kind' = 'flow' AND body->>'inside' = ? ORDER BY created_at").bind(folder).all<{ body: string; owner: string | null }>(), out: Hit[] = [];
  for (const x of results) { const r = await reach(db, { id: x.owner ?? "" }); if (folderLevel(r, folder) === 2 && (await oneMeeting(db, r, id))?.level === 2) out.push({ ...(JSON.parse(x.body) as Flow), owner: x.owner }); }
  return out;
}
/** Each language once, paid for by whoever asked for it first. */
async function translateFor(env: Env, id: string, spoken: Language, hits: Hit[], done: string[] = []) {
  const seen = new Set<string>([spoken, ...done]);
  if (hasAi(env)) for (const f of hits) if (f.translate && !seen.has(f.translate)) { seen.add(f.translate); await startTranslation(env, id, f.translate, f.owner); }
}

/** Runs the rules on a new record, once. Where two rules disagree, the person's own come first, and then the older one. */
export async function applyRules(env: Env, id: string, run: string) {
  const { DB } = env, m = await DB.prepare("SELECT filename, content_type AS contentType, language, owner_id AS owner, folder_id AS folder FROM meetings WHERE id = ? AND run_id = ? AND automated = 0").bind(id, run).first<Facts>();
  if (!m) return;
  const { results } = await DB.prepare("SELECT body FROM rules WHERE enabled AND owner_id IS ? AND body->>'kind' = 'flow' AND body->>'inside' IS NULL ORDER BY created_at").bind(m.owner).all<{ body: string }>();
  const said = await spokenText(DB, id), fits = (f: Flow) => matches(f, { ...m, text: said }), hits = results.map((r): Hit => ({ ...(JSON.parse(r.body) as Flow), owner: m.owner })).filter(fits);
  // The folder may have been closed to them since. Whoever picked a folder while recording meant it.
  const wish = m.folder ? null : first(hits, "folder"), folder = wish && folderLevel(await reach(DB, { id: m.owner ?? "" }), wish) === 2 ? wish : null;
  // Filed first, because who may work on it depends on where it is.
  if (folder) await DB.prepare("UPDATE meetings SET folder_id = COALESCE(folder_id, (SELECT id FROM folders WHERE id = ?)) WHERE id = ? AND run_id = ?").bind(folder, id, run).run();
  const place = m.folder ?? folder;
  if (place) hits.push(...(await watching(DB, id, place)).filter(fits));
  await translateFor(env, id, m.language, hits);
  await DB.prepare("UPDATE meetings SET template = COALESCE(template, ?), minutes_language = COALESCE(?, minutes_language), automated = 1 WHERE id = ? AND run_id = ?").bind(first(hits, "template"), first(hits, "minutesLanguage"), id, run).run();
}

/** Runs the rules of the folder a finished record was just moved into. */
export async function applyFolderRules(env: Env, id: string) {
  const { DB } = env, m = await DB.prepare("SELECT filename, content_type AS contentType, language, owner_id AS owner, folder_id AS folder, status, template, minutes_language AS minutesLanguage, summary_versions AS versions, summary IS NOT NULL AS written, summary_edited AS edited FROM meetings WHERE id = ? AND deleted_at IS NULL AND status IN ('ready', 'summarizing') AND folder_id IS NOT NULL").bind(id)
    .first<Facts & { status: string; template: string | null; minutesLanguage: string | null; versions: string; written: number; edited: number }>();
  const watch = m ? await watching(DB, id, m.folder!) : [];
  if (!m || !watch.length) return;
  const said = await spokenText(DB, id), hits = said ? watch.filter((f) => matches(f, { ...m, text: said })) : [];
  await translateFor(env, id, m.language, hits, (await getTranslations(DB, id)).map((t) => t.language));
  // Minutes somebody corrected are never written over, and the same minutes are not paid for twice.
  if (!hasAi(env) || m.status !== "ready" || m.edited || !hits.some((f) => f.minutes)) return;
  const template = first(hits, "template") ?? m.template, language = first(hits, "minutesLanguage") ?? m.minutesLanguage;
  if (m.written && template === m.template && language === m.minutesLanguage) return;
  if (Object.hasOwn(JSON.parse(m.versions), language ?? "")) return;
  await startRun(env, hits.find((f) => f.minutes)!.owner ?? "", id, "summarize", { minutes: { template, language } });
}

/* ---------- old records ---------- */
const DAY = 86_400_000;
/** Which records a deletion rule takes. A folder that is gone matches nothing, rather than everything. */
function due(s: Sweep, owner: string | null): [string, ...unknown[]] {
  const before = Date.now() - s.days * DAY;
  if (s.what === "trash") return ["m.owner_id IS ?1 AND m.deleted_at < ?2", owner, before];
  return [`m.owner_id IS ?1 AND m.deleted_at IS NULL AND m.status IN ('ready', 'failed') AND max(m.created_at, COALESCE(m.restored_at, 0)) < ?2 AND NOT EXISTS (SELECT 1 FROM stars WHERE meeting_id = m.id)
    AND (?3 IS NULL OR m.folder_id IN (WITH RECURSIVE inside (id) AS (SELECT ?3 UNION SELECT f.id FROM folders f JOIN inside ON f.parent_id = inside.id) SELECT id FROM inside))`, owner, before, s.folder];
}
/** Deleting for good takes several requests a record, so a large backlog is spread over days. */
const AT_ONCE = 150;
/** Runs every deletion rule and trims the activity log. Called once a day. */
export async function sweep(env: Env) {
  await forgetOld(env.DB).catch((e) => console.error("The activity log was not trimmed", e));
  const { results } = await env.DB.prepare("SELECT id, body, owner_id AS owner FROM rules WHERE enabled AND body->>'kind' = 'sweep'").all<{ id: string; body: string; owner: string | null }>();
  let left = AT_ONCE;
  for (const r of results) try {
    const s = JSON.parse(r.body) as Sweep, [where, ...values] = due(s, r.owner);
    if (s.what === "records") { const { results: gone } = await env.DB.prepare(`UPDATE meetings AS m SET deleted_at = ${Date.now()} WHERE ${where} RETURNING id`).bind(...values).all<{ id: string }>(); await logTrashed(env.DB, gone.map((m) => m.id)); continue; }
    for (const m of (await env.DB.prepare(`SELECT m.id FROM meetings m WHERE ${where} ORDER BY m.deleted_at LIMIT ${left}`).bind(...values).all<{ id: string }>()).results) if (await claim(env.DB, m.id, Date.now() - s.days * DAY)) { left--; await deleteForever(env, m.id); await log(env.DB, null, { action: "delete", name: null }, { kind: "meeting", id: m.id }); }
  } catch (e) { console.error("A deletion rule failed", r.id, e); }
}
