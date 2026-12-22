import { Hono } from "hono";
import { type Attachment, type Bookmark, type BookmarkKind, BUILT_IN_KINDS, type Comment, findQuote, type Highlight, isColor, lineAt, lineOf, MAX_ATTACHMENT, MAX_KINDS, MAX_LINE, mergeLines, type Notes } from "../shared/notes";
import type { Segment } from "../shared/types";
import { ownerOf } from "./auth";
import { getSegments } from "./db";
import { log } from "./events";
import { type App, bad, changedOne, json, text } from "./http";
import { later, mailComment } from "./mail";
import type { Record1 } from "./meetings";
import { dropTranslated } from "./words";

export const fileKey = (meeting: string, id: string) => `${meeting}/files/${id}`;

export async function getNotes(db: D1Database, id: string): Promise<Notes> {
  const all = async <T>(cols: string, table: string, order: string) => (await db.prepare(`SELECT id, user_id AS userId, created_at AS createdAt, ${cols} FROM ${table} WHERE meeting_id = ? ORDER BY ${order}`).bind(id).all<T>()).results;
  const [bookmarks, highlights, comments, attachments] = await Promise.all([
    all<Bookmark>("kind, at, note", "bookmarks", "at"), all<Highlight>("idx, at, start, quote, color", "highlights", "idx, start"),
    all<Omit<Comment, "edited"> & { edited: number }>("parent_id AS parentId, at, quote, text, edited", "comments", "created_at"), all<Attachment>("name, type, size", "attachments", "created_at"),
  ]);
  return { bookmarks, highlights, comments: comments.map((c) => ({ ...c, edited: Boolean(c.edited) })), attachments };
}

/** Puts highlights back on their words after the text changed. Those whose words are gone go too. `anew`: the lines themselves are new, so only the time still counts. */
export async function settleHighlights(db: D1Database, id: string, anew = false) {
  const { results } = await db.prepare("SELECT id, idx, at, start, quote FROM highlights WHERE meeting_id = ?").bind(id).all<Pick<Highlight, "id" | "idx" | "at" | "start" | "quote">>();
  if (!results.length) return;
  const segments = await getSegments(db, id), stay: unknown[] = [], go: string[] = [];
  for (const h of results) {
    const line = anew ? lineAt(segments, h.at) : lineOf(segments, h.idx);
    if (!anew && line?.text.startsWith(h.quote, h.start)) continue;
    // Transcribing anew may cut the lines elsewhere, so the neighbours count too.
    const near = line ? (anew ? [line, ...segments.filter((s) => Math.abs(segments.indexOf(s) - segments.indexOf(line)) === 1)] : [line]) : [], home = near.find((s) => s.text.includes(h.quote));
    if (home) stay.push([h.id, home.idx, findQuote(home.text, h.quote, h.start)]); else go.push(h.id);
  }
  await db.batch([
    db.prepare("UPDATE highlights SET idx = v.value->>1, start = v.value->>2 FROM json_each(?) v WHERE highlights.id = v.value->>0").bind(JSON.stringify(stay)),
    db.prepare("DELETE FROM highlights WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(go)),
  ]);
}

/** Everything people add to one record. Mounted inside the record routes, which have checked access already. */
export const notes = new Hono<Record1>();
const moment = (v: unknown) => { if (typeof v !== "number" || !(v >= 0) || v > 1e6) throw bad("Unknown time."); return v; };
const note = (v: unknown) => { if (typeof v !== "string" || v.length > 1000) throw bad("A note can be at most 1000 characters."); return v.trim(); };
const kindOf = async (db: D1Database, v: unknown) => {
  const id = text(v, "Bookmark", 80);
  if (BUILT_IN_KINDS.some((k) => k.id === id) || (await db.prepare("SELECT 1 FROM bookmark_kinds WHERE id = ?").bind(id).first())) return id;
  throw bad("That kind of bookmark no longer exists.", 404);
};

notes.post("/meetings/:id/bookmarks", async (c) => {
  const b = await json(c), id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO bookmarks VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, c.req.param("id"), ownerOf(c.var.user), await kindOf(c.env.DB, b.kind), moment(b.at), note(b.note ?? ""), Date.now()).run();
  return c.json({ id }, 201);
});
notes.patch("/meetings/:id/bookmarks/:item", async (c) => {
  const b = await json(c), { id, item } = c.req.param();
  changedOne(await c.env.DB.prepare("UPDATE bookmarks SET kind = COALESCE(?, kind), note = COALESCE(?, note) WHERE id = ? AND meeting_id = ?").bind(b.kind === undefined ? null : await kindOf(c.env.DB, b.kind), b.note === undefined ? null : note(b.note), item, id).run());
  return c.body(null, 204);
});
notes.delete("/meetings/:id/bookmarks/:item", async (c) => { const { id, item } = c.req.param(); changedOne(await c.env.DB.prepare("DELETE FROM bookmarks WHERE id = ? AND meeting_id = ?").bind(item, id).run()); return c.body(null, 204); });

notes.post("/meetings/:id/highlights", async (c) => {
  const b = await json(c), { id } = c.req.param(), { DB } = c.env, segments = await getSegments(DB, id);
  if (!isColor(b.color)) throw bad("Unknown color.");
  if (!Array.isArray(b.parts) || !b.parts.length || b.parts.length > 200) throw bad("Nothing is selected.");
  // The words are checked against the transcript, which may have changed since the page was loaded.
  const parts = (b.parts as { idx?: unknown; start?: unknown; quote?: unknown }[]).map((p) => {
    const s = segments.find((x) => x.idx === p?.idx), quote = text(p?.quote, "Selection", MAX_LINE);
    if (!s || typeof p.start !== "number") throw bad("The transcript changed. Reload the page and try again.", 409);
    const start = findQuote(s.text, quote, p.start);
    if (start < 0) throw bad("The transcript changed. Reload the page and try again.", 409);
    return { s, quote, start };
  });
  await DB.batch(parts.flatMap(({ s, quote, start }) => [
    // A new highlight replaces those it covers.
    DB.prepare("DELETE FROM highlights WHERE meeting_id = ? AND idx = ? AND start < ? AND start + length(quote) > ?").bind(id, s.idx, start + quote.length, start),
    DB.prepare("INSERT INTO highlights VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), id, ownerOf(c.var.user), s.idx, s.start, start, quote, b.color, Date.now()),
  ]));
  return c.body(null, 201);
});
notes.patch("/meetings/:id/highlights/:item", async (c) => {
  const { color } = await json(c), { id, item } = c.req.param();
  if (!isColor(color)) throw bad("Unknown color.");
  changedOne(await c.env.DB.prepare("UPDATE highlights SET color = ? WHERE id = ? AND meeting_id = ?").bind(color, item, id).run());
  return c.body(null, 204);
});
notes.delete("/meetings/:id/highlights/:item", async (c) => { const { id, item } = c.req.param(); changedOne(await c.env.DB.prepare("DELETE FROM highlights WHERE id = ? AND meeting_id = ?").bind(item, id).run()); return c.body(null, 204); });

// People who can only view a record can still comment on it, so these routes skip the check for editing.
notes.post("/meetings/:id/comments", async (c) => {
  const b = await json(c), words = text(b.text, "Comment", 5000), { id } = c.req.param(), made = crypto.randomUUID(), { DB } = c.env;
  if (b.parentId != null) {
    // Replies stay one level deep.
    const { meta } = await DB.prepare("INSERT INTO comments (id, meeting_id, user_id, parent_id, at, text, created_at) SELECT ?1, ?2, ?3, COALESCE(parent_id, id), at, ?4, ?5 FROM comments WHERE id = ?6 AND meeting_id = ?2").bind(made, id, ownerOf(c.var.user), words, Date.now(), text(b.parentId, "Comment", 80)).run();
    if (!meta.changes) throw bad("That comment was deleted.", 404);
  } else await DB.prepare("INSERT INTO comments (id, meeting_id, user_id, at, quote, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(made, id, ownerOf(c.var.user), b.at == null ? null : moment(b.at), typeof b.quote === "string" && b.quote.trim() ? b.quote.trim().slice(0, 300) : null, words, Date.now()).run();
  if (c.var.user.personal) later(c, mailComment(c.env, c.var.user, id, made));
  return c.json({ id: made }, 201);
});
notes.patch("/meetings/:id/comments/:item", async (c) => {
  const words = text((await json(c)).text, "Comment", 5000), { id, item } = c.req.param();
  changedOne(await c.env.DB.prepare("UPDATE comments SET text = ?, edited = 1 WHERE id = ? AND meeting_id = ? AND user_id IS ?").bind(words, item, id, ownerOf(c.var.user)).run());
  return c.body(null, 204);
});
notes.delete("/meetings/:id/comments/:item", async (c) => {
  const { id, item } = c.req.param();
  changedOne(await c.env.DB.prepare("DELETE FROM comments WHERE id = ? AND meeting_id = ? AND (user_id IS ? OR ? = 2)").bind(item, id, ownerOf(c.var.user), c.var.level).run());
  return c.body(null, 204);
});

notes.post("/meetings/:id/attachments", async (c) => {
  const { id } = c.req.param(), name = text(c.req.query("name"), "File name", 300), length = Number(c.req.header("content-length")), made = crypto.randomUUID(), type = c.req.header("content-type")?.slice(0, 100) || "application/octet-stream";
  if (!(length > 0) || !c.req.raw.body) throw bad("The file is empty.");
  if (length > MAX_ATTACHMENT) throw bad("Attachments can be at most 50 MB.", 413);
  await c.env.FILES.put(fileKey(id, made), c.req.raw.body, { httpMetadata: { contentType: type } });
  await c.env.DB.prepare("INSERT INTO attachments VALUES (?, ?, ?, ?, ?, ?, ?)").bind(made, id, ownerOf(c.var.user), name, type, length, Date.now()).run();
  return c.json({ id: made }, 201);
});
/** Pictures that cannot carry a script may be shown on the page. Everything else can only be downloaded. */
const SHOWN = ["image/png", "image/jpeg", "image/webp", "image/gif"];
notes.get("/meetings/:id/attachments/:item", async (c) => {
  const { id, item } = c.req.param(), a = await c.env.DB.prepare("SELECT name, type FROM attachments WHERE id = ? AND meeting_id = ?").bind(item, id).first<{ name: string; type: string }>(), o = a && (await c.env.FILES.get(fileKey(id, item)));
  if (!a || !o) throw bad("Not found.", 404);
  const shown = c.req.query("show") !== undefined && SHOWN.includes(a.type);
  if (!shown) await log(c.env.DB, c.var.user, { action: "export", format: "file" }, { kind: "meeting", id });
  return new Response(o.body, { headers: { "content-type": shown ? a.type : "application/octet-stream", "content-length": String(o.size), "content-disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16)}`)}`, "content-security-policy": "default-src 'none'; sandbox", "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600" } });
});
notes.delete("/meetings/:id/attachments/:item", async (c) => {
  const { id, item } = c.req.param();
  changedOne(await c.env.DB.prepare("DELETE FROM attachments WHERE id = ? AND meeting_id = ?").bind(item, id).run());
  await c.env.FILES.delete(fileKey(id, item));
  return c.body(null, 204);
});

/* ---------- changing many lines ---------- */
/** Changes lines that still read as the person saw them, and tells how many did. */
notes.put("/meetings/:id/lines", async (c) => {
  const { lines } = await json(c), { id } = c.req.param();
  if (!Array.isArray(lines) || !lines.length || lines.length > 20_000 || !lines.every((l) => Number.isInteger(l?.idx) && typeof l.was === "string" && typeof l.text === "string" && l.text.trim() && l.text.length <= MAX_LINE)) throw bad("A line cannot be empty.");
  const { meta } = await c.env.DB.prepare("UPDATE segments SET text = v.value->>'text' FROM json_each(?) v WHERE meeting_id = ? AND idx = v.value->>'idx' AND segments.text = v.value->>'was'").bind(JSON.stringify(lines), id).run();
  await settleHighlights(c.env.DB, id);
  await dropTranslated(c.env.DB, id, lines.map((l: { idx: number }) => l.idx)).run();
  return c.json({ changed: meta.changes });
});
/** Joins one line with the one above it, or every run of lines by the same speaker. */
notes.post("/meetings/:id/merge", async (c) => {
  const { idx } = await json(c), { id } = c.req.param(), { DB } = c.env, before = await getSegments(DB, id);
  if (idx !== undefined && !before.slice(1).some((s) => s.idx === idx)) throw bad("There is no line above this one.");
  const { lines, moved } = mergeLines(before, (above, s: Segment) => above.text.length + s.text.length < MAX_LINE && (idx === undefined ? above.speaker === s.speaker : s.idx === idx)), kept = JSON.stringify(lines.filter((l) => moved.some((m) => m.into === l.idx)));
  if (moved.length) await DB.batch([
    DB.prepare("UPDATE highlights SET idx = v.value->>'into', start = start + (v.value->>'by') FROM json_each(?) v WHERE meeting_id = ? AND idx = v.value->>'idx'").bind(JSON.stringify(moved), id),
    dropTranslated(DB, id, moved.flatMap((x) => [x.idx, x.into])),
    DB.prepare("DELETE FROM segments WHERE meeting_id = ? AND idx IN (SELECT value->>'idx' FROM json_each(?))").bind(id, JSON.stringify(moved)),
    DB.prepare("UPDATE segments SET text = v.value->>'text', end = v.value->>'end' FROM json_each(?) v WHERE meeting_id = ? AND idx = v.value->>'idx'").bind(kept, id),
  ]);
  return c.json({ merged: moved.length });
});

/* ---------- kinds of bookmarks, for the whole workspace ---------- */
export const bookmarkKinds = new Hono<App>();
bookmarkKinds.get("/bookmarks", async (c) => c.json((await c.env.DB.prepare("SELECT id, name, color FROM bookmark_kinds ORDER BY created_at").all<BookmarkKind>()).results));
bookmarkKinds.post("/bookmarks", async (c) => {
  const b = await json(c), name = text(b.name, "Name", 40), id = crypto.randomUUID();
  if (!isColor(b.color)) throw bad("Unknown color.");
  const { meta } = await c.env.DB.prepare("INSERT INTO bookmark_kinds SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM bookmark_kinds) < ?").bind(id, name, b.color, Date.now(), MAX_KINDS).run();
  if (!meta.changes) throw bad("There can be at most 30 custom bookmarks.");
  return c.json({ id }, 201);
});
bookmarkKinds.put("/bookmarks/:id", async (c) => {
  const b = await json(c), name = text(b.name, "Name", 40);
  if (!isColor(b.color)) throw bad("Unknown color.");
  changedOne(await c.env.DB.prepare("UPDATE bookmark_kinds SET name = ?, color = ? WHERE id = ?").bind(name, b.color, c.req.param("id")).run());
  return c.body(null, 204);
});
/** Bookmarks of a deleted kind stay, as key points. */
bookmarkKinds.delete("/bookmarks/:id", async (c) => {
  const id = c.req.param("id"), { DB } = c.env;
  await DB.batch([DB.prepare("UPDATE bookmarks SET kind = 'key' WHERE kind = ?").bind(id), DB.prepare("DELETE FROM bookmark_kinds WHERE id = ?").bind(id)]);
  return c.body(null, 204);
});
