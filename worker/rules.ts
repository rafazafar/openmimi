import * as queries from "./repositories/rules";
import { Hono } from "hono";
import { isWritten } from "../shared/languages";
import {
  acts,
  type Flow,
  matches,
  MAX_RULE_WORDS,
  MAX_RULES,
  type Rule,
  safeWebhook,
  type Sweep,
  SWEEP_DAYS,
} from "../shared/rules";
import { readSummary, summaryText } from "../shared/minutes";
import { exportMinutes } from "../shared/transcript";
import { isLanguage, type Language } from "../shared/meetings";
import { folderLevel, oneMeeting, reach } from "./access";
import { enabled } from "./aiConfig";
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

/** Rules made before accounts have no owner and, like such records, belong to everyone. */

const tidy = (r: Row): Rule => ({ ...r, enabled: r.enabled === 1, body: JSON.parse(r.body) as Flow | Sweep });

async function readBody(db: D1Database, user: User, v: unknown): Promise<Flow | Sweep> {
  const b = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>,
    unknown = () => bad("This rule is not complete.");
  const folder = b.folder === null ? null : text(b.folder, "Folder", 80);
  if (folder) needFolder(await reach(db, user), folder, 2);
  if (b.kind === "sweep") {
    if (
      (b.what !== "records" && b.what !== "trash") ||
      !(SWEEP_DAYS as readonly unknown[]).includes(b.days) ||
      (b.what === "trash" && folder)
    )
      throw unknown();
    return { kind: "sweep", what: b.what, days: b.days as number, folder };
  }
  const written = (x: unknown) => {
    if (x === null) return null;
    if (!isWritten(x)) throw unknown();
    return x;
  };
  const inside = b.inside === null ? null : text(b.inside, "Folder", 80);
  if (inside) needFolder(await reach(db, user), inside, 2);
  // Moving on from there could send a record around in circles between two rules.
  if (inside && folder) throw unknown();
  if (
    b.kind !== "flow" ||
    typeof b.minutes !== "boolean" ||
    !Array.isArray(b.words) ||
    b.words.length > MAX_RULE_WORDS ||
    !["any", "audio", "video"].includes(b.media as string) ||
    !(b.spoken === null || isLanguage(b.spoken))
  )
    throw unknown();
  let webhook: string | null = null;
  if (b.webhook !== undefined && b.webhook !== null && b.webhook !== "") {
    webhook = safeWebhook(b.webhook);
    if (!webhook) throw bad("Enter a public https:// webhook URL.");
  }
  const flow: Flow = {
    kind: "flow",
    inside,
    words: b.words.map((w) => text(w, "Word", 100)),
    media: b.media as Flow["media"],
    spoken: b.spoken,
    folder,
    minutes: b.minutes,
    template: b.minutes ? await pickTemplate(db, user, b.template) : null,
    minutesLanguage: b.minutes ? written(b.minutesLanguage) : null,
    translate: written(b.translate),
    webhook,
  };
  if (!acts(flow)) throw bad("Choose at least one thing the rule should do.");
  return flow;
}

export const rules = new Hono<App>();
rules.get("/rules", async (c) =>
  c.json((await queries.list(c.env.DB, ownerOf(c.var.user)).all<Row>()).results.map(tidy)),
);
rules.post("/rules", async (c) => {
  const b = await json(c),
    { DB } = c.env,
    owner = ownerOf(c.var.user),
    id = crypto.randomUUID(),
    name = text(b.name, "Name", 80),
    body = await readBody(DB, c.var.user, b.body);
  if (b.enabled !== undefined && typeof b.enabled !== "boolean") throw bad("Unknown setting.");
  const { meta } = await queries
    .insert(DB, id, owner, name, JSON.stringify(body), Date.now(), MAX_RULES, Number(b.enabled !== false))
    .run();
  if (!meta.changes) throw bad(`There can be at most ${MAX_RULES} rules.`);
  return c.json({ id }, 201);
});
rules.patch("/rules/:id", async (c) => {
  const b = await json(c),
    { DB } = c.env,
    name = b.name === undefined ? null : text(b.name, "Name", 80),
    body = b.body === undefined ? null : JSON.stringify(await readBody(DB, c.var.user, b.body));
  if (b.enabled !== undefined && typeof b.enabled !== "boolean") throw bad("Unknown setting.");
  changedOne(
    await queries
      .edit(
        DB,
        c.req.param("id"),
        ownerOf(c.var.user),
        name,
        body,
        b.enabled === undefined ? null : Number(b.enabled),
      )
      .run(),
  );
  return c.body(null, 204);
});
rules.delete("/rules/:id", async (c) => {
  changedOne(await queries.remove(c.env.DB, c.req.param("id"), ownerOf(c.var.user)).run());
  return c.body(null, 204);
});
/** How many records a deletion rule would take right now, so nobody is surprised by it. */
rules.post("/rules/count", async (c) => {
  const b = await json(c),
    body = await readBody(c.env.DB, c.var.user, b.body);
  if (body.kind !== "sweep") throw bad("This rule is not complete.");
  // A rule from before accounts works on the records from before accounts.
  const known =
    typeof b.id === "string"
      ? await queries.owner(c.env.DB, b.id, ownerOf(c.var.user)).first<{ owner: string | null }>()
      : null;
  const owner = known ? known.owner : ownerOf(c.var.user);
  return c.json({ count: await queries.countDue(c.env.DB, body, owner).first<number>("n") });
});

/* ---------- new records, and records that arrive in a folder ---------- */
type Hit = Flow & { owner: string | null };
type Facts = {
  filename: string;
  contentType: string;
  language: Language;
  owner: string | null;
  folder: string | null;
};
const first = <K extends "folder" | "template" | "minutesLanguage">(hits: Hit[], k: K) =>
  hits.find((f) => f[k])?.[k] ?? null;
const spokenText = async (db: D1Database, id: string) =>
  (await getSegments(db, id)).map((s) => s.text).join("\n");
/** The rules watching this folder. Each works only where the person who made it may still edit both the folder and the record. */
async function watching(db: D1Database, id: string, folder: string): Promise<Hit[]> {
  const { results } = await queries.watching(db, folder).all<{ body: string; owner: string | null }>(),
    out: Hit[] = [];
  for (const x of results) {
    const r = await reach(db, { id: x.owner ?? "" });
    if (folderLevel(r, folder) === 2 && (await oneMeeting(db, r, id))?.level === 2)
      out.push({ ...(JSON.parse(x.body) as Flow), owner: x.owner });
  }
  return out;
}
/** Each language once, paid for by whoever asked for it first. */
async function translateFor(env: Env, id: string, spoken: Language, hits: Hit[], done: string[] = []) {
  const seen = new Set<string>([spoken, ...done]);
  if (await enabled(env, "translate"))
    for (const f of hits)
      if (f.translate && !seen.has(f.translate)) {
        seen.add(f.translate);
        await startTranslation(env, id, f.translate, f.owner);
      }
}

/** Runs the rules on a new record, once. Where two rules disagree, the person's own come first, and then the older one. */
export async function applyRules(env: Env, id: string, run: string) {
  const { DB } = env,
    m = await queries.currentRun(DB, id, run).first<Facts>();
  if (!m) return;
  const { results } = await queries.enabled(DB, m.owner).all<{ body: string }>();
  const said = await spokenText(DB, id),
    fits = (f: Flow) => matches(f, { ...m, text: said }),
    hits = results.map((r): Hit => ({ ...(JSON.parse(r.body) as Flow), owner: m.owner })).filter(fits);
  // The folder may have been closed to them since. Whoever picked a folder while recording meant it.
  const wish = m.folder ? null : first(hits, "folder"),
    folder = wish && folderLevel(await reach(DB, { id: m.owner ?? "" }), wish) === 2 ? wish : null;
  // Filed first, because who may work on it depends on where it is.
  if (folder) await queries.move(DB, folder, id, run).run();
  const place = m.folder ?? folder;
  if (place) hits.push(...(await watching(DB, id, place)).filter(fits));
  await translateFor(env, id, m.language, hits);
  await queries.applyTemplate(DB, first(hits, "template"), first(hits, "minutesLanguage"), id, run).run();
}

function webhookPayload(
  url: string,
  meeting: { id: string; name: string; createdAt: number; folder: string | null },
  summary: ReturnType<typeof readSummary>,
  origin?: string,
) {
  const host = new URL(url).hostname.toLowerCase(),
    link = origin ? `${origin.replace(/\/$/, "")}/m/${meeting.id}` : null,
    markdown = summary
      ? exportMinutes({ id: meeting.id, name: meeting.name, createdAt: meeting.createdAt, summary }, origin)
      : `# ${meeting.name}${link ? `\n\n${link}` : ""}\n`,
    recap = summary ? summaryText(summary).trim() : "",
    bodyText = [`*${meeting.name}*`, recap, link].filter(Boolean).join("\n\n");
  if (host === "hooks.slack.com" || host.endsWith(".hooks.slack.com")) return { text: bodyText };
  if (host === "discord.com" || host === "discordapp.com" || host.endsWith(".discord.com")) {
    const content = [`**${meeting.name}**`, recap, link].filter(Boolean).join("\n\n");
    return { content: content.length > 1950 ? `${content.slice(0, 1949)}…` : content };
  }
  return {
    event: "meeting.ready",
    text: bodyText,
    markdown,
    meeting: {
      id: meeting.id,
      title: meeting.name,
      url: link,
      createdAt: meeting.createdAt,
      folderId: meeting.folder,
    },
    summary,
  };
}

/** Sends matching webhook actions once the meeting and its minutes are ready. */
export async function deliverWebhooks(env: Env, id: string, run: string, origin?: string) {
  const { DB } = env,
    m = await queries
      .meetingForWebhook(DB, id, run)
      .first<Facts & { id: string; name: string; createdAt: number; summary: string | null }>();
  if (!m) return;
  const { results } = await queries.enabled(DB, m.owner).all<{ body: string }>();
  const said = await spokenText(DB, id),
    fits = (f: Flow) => matches(f, { ...m, text: said });
  const hits: Hit[] = results
    .map((r): Hit => ({ ...(JSON.parse(r.body) as Flow), owner: m.owner }))
    .filter(fits);
  if (m.folder) hits.push(...(await watching(DB, id, m.folder)).filter(fits));
  const targets = [
    ...new Set(hits.map((h) => safeWebhook(h.webhook)).filter((u): u is string => Boolean(u))),
  ];
  if (!targets.length) return;
  const summary = readSummary(m.summary);
  await Promise.all(
    targets.map((url) =>
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "OpenMimi" },
        body: JSON.stringify(webhookPayload(url, m, summary, origin)),
        signal: AbortSignal.timeout(8000),
      }).catch((e) => console.error("Webhook delivery failed", id, e)),
    ),
  );
}

/** Runs the rules of the folder a finished record was just moved into. */
export async function applyFolderRules(env: Env, id: string) {
  const { DB } = env,
    m = await queries.facts(DB, id).first<
      Facts & {
        status: string;
        template: string | null;
        minutesLanguage: string | null;
        versions: string;
        written: number;
        edited: number;
      }
    >();
  const watch = m ? await watching(DB, id, m.folder!) : [];
  if (!m || !watch.length) return;
  const said = await spokenText(DB, id),
    hits = said ? watch.filter((f) => matches(f, { ...m, text: said })) : [];
  await translateFor(
    env,
    id,
    m.language,
    hits,
    (await getTranslations(DB, id)).map((t) => t.language),
  );
  // Minutes somebody corrected are never written over, and the same minutes are not paid for twice.
  if (!(await enabled(env, "minutes")) || m.status !== "ready" || m.edited || !hits.some((f) => f.minutes))
    return;
  const template = first(hits, "template") ?? m.template,
    language = first(hits, "minutesLanguage") ?? m.minutesLanguage;
  if (m.written && template === m.template && language === m.minutesLanguage) return;
  if (Object.hasOwn(JSON.parse(m.versions), language ?? "")) return;
  await startRun(env, hits.find((f) => f.minutes)!.owner ?? "", id, "summarize", {
    minutes: { template, language },
  });
}

/* ---------- old records ---------- */
const DAY = 86_400_000;
/** Deleting for good takes several requests a record, so a large backlog is spread over days. */
const AT_ONCE = 150;
/** Runs every deletion rule and trims the activity log. Called once a day. */
export async function sweep(env: Env) {
  await forgetOld(env.DB).catch((e) => console.error("The activity log was not trimmed", e));
  const { results } = await queries.sweeps(env.DB).all<{ id: string; body: string; owner: string | null }>();
  let left = AT_ONCE;
  for (const r of results)
    try {
      const s = JSON.parse(r.body) as Sweep;
      if (s.what === "records") {
        const { results: gone } = await queries.trashDue(env.DB, s, r.owner).all<{ id: string }>();
        await logTrashed(
          env.DB,
          gone.map((m) => m.id),
        );
        continue;
      }
      for (const m of (await queries.expired(env.DB, s, r.owner, left).all<{ id: string }>()).results)
        if (await claim(env.DB, m.id, Date.now() - s.days * DAY)) {
          left--;
          await deleteForever(env, m.id);
          await log(env.DB, null, { action: "delete", name: null }, { kind: "meeting", id: m.id });
        }
    } catch (e) {
      console.error("A deletion rule failed", r.id, e);
    }
}
