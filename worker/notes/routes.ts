import { input } from "../contracts";
import { changeLines, mergeLines } from "../../shared/contracts/transcript";
import { Hono } from "hono";
import { BUILT_IN_KINDS, findQuote, isColor, MAX_ATTACHMENT, MAX_KINDS, MAX_LINE } from "../../shared/notes";

import { ownerOf } from "../auth";
import { getSegments } from "../db";
import { log } from "../events";
import { type App, bad, changedOne, fileName, json, text } from "../http";
import { later, mailComment } from "../mail";
import type { Record1 } from "../meetings";
import * as repo from "./repository";
import { editLines, merge } from "./transcript";

export const fileKey = (meeting: string, id: string) => `${meeting}/files/${id}`;

/** Everything people add to one record. Mounted inside the record routes, which have checked access already. */
export const notes = new Hono<Record1>();
const moment = (v: unknown) => {
  if (typeof v !== "number" || !(v >= 0) || v > 1e6) throw bad("Unknown time.");
  return v;
};
const note = (v: unknown) => {
  if (typeof v !== "string" || v.length > 1000) throw bad("A note can be at most 1000 characters.");
  return v.trim();
};
const kindOf = async (db: D1Database, v: unknown) => {
  const id = text(v, "Bookmark", 80);
  if (BUILT_IN_KINDS.some((k) => k.id === id) || (await repo.hasKind(db, id))) return id;
  throw bad("That kind of bookmark no longer exists.", 404);
};

notes.post("/meetings/:id/bookmarks", async (c) => {
  const b = await json(c),
    id = crypto.randomUUID();
  await repo.addBookmark(
    c.env.DB,
    id,
    c.req.param("id"),
    ownerOf(c.var.user),
    await kindOf(c.env.DB, b.kind),
    moment(b.at),
    note(b.note ?? ""),
    Date.now(),
  );
  return c.json({ id }, 201);
});
notes.patch("/meetings/:id/bookmarks/:item", async (c) => {
  const b = await json(c),
    { id, item } = c.req.param();
  changedOne(
    await repo.changeBookmark(
      c.env.DB,
      b.kind === undefined ? null : await kindOf(c.env.DB, b.kind),
      b.note === undefined ? null : note(b.note),
      item,
      id,
    ),
  );
  return c.body(null, 204);
});
notes.delete("/meetings/:id/bookmarks/:item", async (c) => {
  const { id, item } = c.req.param();
  changedOne(await repo.deleteBookmark(c.env.DB, item, id));
  return c.body(null, 204);
});

notes.post("/meetings/:id/highlights", async (c) => {
  const b = await json(c),
    { id } = c.req.param(),
    { DB } = c.env,
    segments = await getSegments(DB, id);
  if (!isColor(b.color)) throw bad("Unknown color.");
  if (!Array.isArray(b.parts) || !b.parts.length || b.parts.length > 200) throw bad("Nothing is selected.");
  // The words are checked against the transcript, which may have changed since the page was loaded.
  const parts = (b.parts as { idx?: unknown; start?: unknown; quote?: unknown }[]).map((p) => {
    const s = segments.find((x) => x.idx === p?.idx),
      quote = text(p?.quote, "Selection", MAX_LINE);
    if (!s || typeof p.start !== "number")
      throw bad("The transcript changed. Reload the page and try again.", 409);
    const start = findQuote(s.text, quote, p.start);
    if (start < 0) throw bad("The transcript changed. Reload the page and try again.", 409);
    return { s, quote, start };
  });

  await repo.replaceHighlights(DB, id, ownerOf(c.var.user), b.color, parts);
  return c.body(null, 201);
});
notes.patch("/meetings/:id/highlights/:item", async (c) => {
  const { color } = await json(c),
    { id, item } = c.req.param();
  if (!isColor(color)) throw bad("Unknown color.");
  changedOne(await repo.changeColor(c.env.DB, color, item, id));
  return c.body(null, 204);
});
notes.delete("/meetings/:id/highlights/:item", async (c) => {
  const { id, item } = c.req.param();
  changedOne(await repo.deleteHighlight(c.env.DB, item, id));
  return c.body(null, 204);
});

// People who can only view a record can still comment on it, so these routes skip the check for editing.
notes.post("/meetings/:id/comments", async (c) => {
  const b = await json(c),
    words = text(b.text, "Comment", 5000),
    { id } = c.req.param(),
    made = crypto.randomUUID(),
    { DB } = c.env;
  if (b.parentId != null) {
    // Replies stay one level deep.
    const { meta } = await repo.reply(
      DB,
      made,
      id,
      ownerOf(c.var.user),
      words,
      Date.now(),
      text(b.parentId, "Comment", 80),
    );
    if (!meta.changes) throw bad("That comment was deleted.", 404);
  } else
    await repo.comment(
      DB,
      made,
      id,
      ownerOf(c.var.user),
      b.at == null ? null : moment(b.at),
      typeof b.quote === "string" && b.quote.trim() ? b.quote.trim().slice(0, 300) : null,
      words,
      Date.now(),
    );
  if (c.var.user.personal) later(c, mailComment(c.env, c.var.user, id, made));
  return c.json({ id: made }, 201);
});
notes.patch("/meetings/:id/comments/:item", async (c) => {
  const words = text((await json(c)).text, "Comment", 5000),
    { id, item } = c.req.param();
  changedOne(await repo.editComment(c.env.DB, words, item, id, ownerOf(c.var.user)));
  return c.body(null, 204);
});
notes.delete("/meetings/:id/comments/:item", async (c) => {
  const { id, item } = c.req.param();
  changedOne(await repo.deleteComment(c.env.DB, item, id, ownerOf(c.var.user), c.var.level));
  return c.body(null, 204);
});

notes.post("/meetings/:id/attachments", async (c) => {
  const { id } = c.req.param(),
    name = text(c.req.query("name"), "File name", 300),
    length = Number(c.req.header("content-length")),
    made = crypto.randomUUID(),
    type = c.req.header("content-type")?.slice(0, 100) || "application/octet-stream";
  if (!(length > 0) || !c.req.raw.body) throw bad("The file is empty.");
  if (length > MAX_ATTACHMENT) throw bad("Attachments can be at most 50 MB.", 413);
  await c.env.FILES.put(fileKey(id, made), c.req.raw.body, { httpMetadata: { contentType: type } });
  await repo.addAttachment(c.env.DB, made, id, ownerOf(c.var.user), name, type, length, Date.now());
  return c.json({ id: made }, 201);
});
/** Pictures that cannot carry a script may be shown on the page. Everything else can only be downloaded. */
const SHOWN = ["image/png", "image/jpeg", "image/webp", "image/gif"];
notes.get("/meetings/:id/attachments/:item", async (c) => {
  const { id, item } = c.req.param(),
    a = await repo.getAttachment(c.env.DB, item, id),
    o = a && (await c.env.FILES.get(fileKey(id, item)));
  if (!a || !o) throw bad("Not found.", 404);
  const shown = c.req.query("show") !== undefined && SHOWN.includes(a.type);
  if (!shown) await log(c.env.DB, c.var.user, { action: "export", format: "file" }, { kind: "meeting", id });
  return new Response(o.body, {
    headers: {
      "content-type": shown ? a.type : "application/octet-stream",
      "content-length": String(o.size),
      "content-disposition": `${shown ? "inline" : "attachment"}; ${fileName(a.name)}`,
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=3600",
    },
  });
});
notes.delete("/meetings/:id/attachments/:item", async (c) => {
  const { id, item } = c.req.param();
  changedOne(await repo.deleteAttachment(c.env.DB, item, id));
  await c.env.FILES.delete(fileKey(id, item));
  return c.body(null, 204);
});

/* ---------- changing many lines ---------- */
/** Changes lines that still read as the person saw them, and tells how many did. */
notes.put(changeLines.path, async (c) => {
  return c.json(await editLines(c.env.DB, c.req.param("id"), (await input(c, changeLines.input)).lines));
});
/** Joins one line with the one above it, or every run of lines by the same speaker. */
notes.post(mergeLines.path, async (c) => {
  return c.json(await merge(c.env.DB, c.req.param("id"), (await input(c, mergeLines.input)).idx));
});

/* ---------- kinds of bookmarks, for the whole workspace ---------- */
export const bookmarkKinds = new Hono<App>();
bookmarkKinds.get("/bookmarks", async (c) => c.json((await repo.kinds(c.env.DB)).results));
bookmarkKinds.post("/bookmarks", async (c) => {
  const b = await json(c),
    name = text(b.name, "Name", 40),
    id = crypto.randomUUID();
  if (!isColor(b.color)) throw bad("Unknown color.");
  const { meta } = await repo.addKind(c.env.DB, id, name, b.color, Date.now(), MAX_KINDS);
  if (!meta.changes) throw bad("There can be at most 30 custom bookmarks.");
  return c.json({ id }, 201);
});
bookmarkKinds.put("/bookmarks/:id", async (c) => {
  const b = await json(c),
    name = text(b.name, "Name", 40);
  if (!isColor(b.color)) throw bad("Unknown color.");
  changedOne(await repo.updateKind(c.env.DB, name, b.color, c.req.param("id")));
  return c.body(null, 204);
});
/** Bookmarks of a deleted kind stay, as key points. */
bookmarkKinds.delete("/bookmarks/:id", async (c) => {
  const id = c.req.param("id"),
    { DB } = c.env;

  await repo.deleteKind(DB, id);
  return c.body(null, 204);
});
