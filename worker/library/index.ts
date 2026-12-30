import { type Context, Hono } from "hono";
import { folderLevel, listMeetings, oneMeeting, reach, type Reach, sharing, visibleFolders } from "../access";
import { VIEWS, type View } from "../../shared/library";
import { folderCreate, folderEdit, sharingEdit, personEdit } from "../../shared/contracts/library";
import { getUsage } from "../db";
import { log } from "../events";
import { later, mailShared } from "../mail";
import { type App, bad, changedOne } from "../http";
import { input } from "../contracts";
import { needFolder } from "./policy";
import { changeFolder, createFolder, deleteFolder } from "./folders";
import { type Item, shareWithPerson, shareWorkspace } from "./sharing";
import { setStar } from "./repository";
import { restore, deleteForever } from "./trash";
export { claim, deleteForever } from "./trash";
export { needFolder, checkOpening, parent } from "./policy";
type C = Context<App>;
const mine = (c: C) => reach(c.env.DB, c.var.user);
/** A folder or record someone wants to share or star. */
async function item(c: C, r: Reach): Promise<Item> {
  const kind = c.req.path.startsWith("/api/folders/") ? "folder" : "meeting",
    id = c.req.param("id")!;
  if (kind === "folder") {
    needFolder(r, id, 1);
    const f = r.rows.get(id)!;
    return { kind, id, folderId: f.parentId, ownerId: f.ownerId, level: folderLevel(r, id) };
  }
  const m = await oneMeeting<{ realFolder: string | null }>(c.env.DB, r, id, ", m.folder_id AS realFolder");
  if (!m || m.deletedAt) throw bad("This meeting does not exist.", 404);
  return { kind, id, folderId: m.realFolder, ownerId: m.ownerId, level: m.level };
}
async function shareable(c: C) {
  if (!c.var.user.personal)
    throw bad("Sharing needs personal accounts, which come with Cloudflare Access.", 403);
  const r = await mine(c),
    it = await item(c, r);
  return { r, it };
}

export const library = new Hono<App>();
library.get("/usage", async (c) => c.json(await getUsage(c.env.DB)));

library.get("/folders", async (c) => c.json(await visibleFolders(c.env.DB, await mine(c))));
/** Without a parent it makes a project. */

library.post(folderCreate.path, async (c) =>
  c.json(await createFolder(c.env.DB, c.var.user, await input(c, folderCreate.input)), 201),
);
library.patch(folderEdit.path, async (c) => {
  await changeFolder(c.env.DB, c.var.user, c.req.param("id"), await input(c, folderEdit.input));
  return c.body(null, 204);
});
library.delete("/folders/:id", async (c) => {
  await deleteFolder(c.env.DB, c.var.user, c.req.param("id"));
  return c.body(null, 204);
});
library.get("/meetings", async (c) => {
  const r = await mine(c),
    q = (c.req.query("q") ?? "").trim().slice(0, 200),
    folder = c.req.query("folder"),
    speaker = (c.req.query("speaker") ?? "").trim().slice(0, 80),
    view = c.req.query("view") ?? "recent";
  if (q || speaker) {
    const scopedFolder = folder && folder !== "none" ? folder : undefined;
    if (scopedFolder) needFolder(r, scopedFolder, 1);
    return c.json(
      await listMeetings(c.env.DB, r, { find: q, folder: scopedFolder, speaker: speaker || undefined }),
    );
  }
  if (folder !== undefined && folder !== "none") needFolder(r, folder, 1);
  if (folder !== undefined)
    return c.json(await listMeetings(c.env.DB, r, { folder: folder === "none" ? null : folder }));
  if (!(VIEWS as readonly string[]).includes(view)) throw bad("Unknown list.");
  const project = c.req.query("project");
  if (project !== undefined && project !== "none") needFolder(r, project, 1);
  return c.json(
    await listMeetings(c.env.DB, r, { view: view as View, project: project === "none" ? null : project }),
  );
});

for (const kind of ["folder", "meeting"] as const) {
  library.put(`/${kind}s/:id/star`, async (c) => {
    const it = await item(c, await mine(c));

    await setStar(c.env.DB, kind, c.var.user.id, it.id, true);
    return c.body(null, 204);
  });
  library.delete(`/${kind}s/:id/star`, async (c) => {
    await setStar(c.env.DB, kind, c.var.user.id, c.req.param("id"), false);
    return c.body(null, 204);
  });

  library.get(`/${kind}s/:id/sharing`, async (c) => {
    const { r, it } = await shareable(c);
    return c.json(await sharing(c.env.DB, r, kind, it.id, it.folderId));
  });
  /** What the whole workspace may do with it. Only its owner decides, and something without an owner gets the person who closes it as one. */
  library.patch(sharingEdit.path(`${kind}s`, ":id"), async (c) => {
    const { everyone } = await input(c, sharingEdit.input),
      { it } = await shareable(c);
    await shareWorkspace(c.env.DB, c.var.user, it, everyone);
    return c.body(null, 204);
  });
  /** Gives one person access, changes it, or takes it away with level 0. */
  library.put(personEdit.path(`${kind}s`, ":id", ":person"), async (c) => {
    const { level } = await input(c, personEdit.input),
      { it } = await shareable(c),
      person = c.req.param("person");
    if (await shareWithPerson(c.env.DB, c.var.user, it, person, level))
      later(c, mailShared(c.env, c.var.user, person, kind, it.id));
    return c.body(null, 204);
  });
}
const trashed = async (c: C, id: string) => {
  const r = await mine(c),
    m = await oneMeeting<{ realFolder: string | null }>(c.env.DB, r, id, ", m.folder_id AS realFolder");
  if (!m?.deletedAt || m.level < 2) throw bad("Not found.", 404);
  return {
    name: m.name,
    open: m.everyone > 0 && (m.realFolder === null || (r.places.get(m.realFolder)?.everyone ?? 0) > 0),
  };
};
library.post("/trash/:id/restore", async (c) => {
  await trashed(c, c.req.param("id"));

  changedOne(await restore(c.env.DB, c.req.param("id")));
  await log(c.env.DB, c.var.user, { action: "restore" }, { kind: "meeting", id: c.req.param("id") });
  return c.body(null, 204);
});
library.delete("/trash/:id", async (c) => {
  const id = c.req.param("id"),
    { name, open } = await trashed(c, id);
  await deleteForever(c.env, id);
  await log(c.env.DB, c.var.user, { action: "delete", name: open ? name : null }, { kind: "meeting", id });
  return c.body(null, 204);
});
