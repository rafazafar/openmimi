import type { FolderCreate, FolderEdit } from "../../shared/contracts/library";
import { folderAndInside, folderLevel, reach } from "../access";
import { ownerOf, type User } from "../auth";
import { log } from "../events";
import { bad, changedOne } from "../http";
import { needFolder, checkPlace, checkOpening } from "./policy";
import { insertFolder, updateFolder, removeProject, removeFolder } from "./repository";

export async function createFolder(db: D1Database, user: User, body: FolderCreate) {
  const to = body.parentId ?? null;
  checkPlace(await reach(db, user), to);
  const id = crypto.randomUUID();
  await insertFolder(db, id, body.name, to, ownerOf(user), !!body.private && user.personal);
  return { id };
}
export async function changeFolder(db: D1Database, user: User, id: string, body: FolderEdit) {
  const to = body.parentId,
    r = await reach(db, user);
  needFolder(r, id, 2);
  if (to === null && r.rows.get(id)!.parentId !== null)
    throw bad("A folder stays inside a project. Move it to a project or to another folder.");
  if (to !== undefined) {
    const f = r.rows.get(id)!;
    checkPlace(r, to, id);
    checkOpening(r, { ownerId: f.ownerId, everyone: f.everyone, from: f.parentId }, to);
  }

  changedOne(await updateFolder(db, id, body.name ?? null, to));
}
export async function deleteFolder(DB: D1Database, user: User, id: string) {
  const r = await reach(DB, user);
  needFolder(r, id, 2);
  const was = r.rows.get(id)!,
    name = r.places.get(id)!.everyone > 0 ? was.name : null;
  if (was.parentId === null) {
    const all = folderAndInside(r, id);
    // Somebody may keep a private folder in an open project. It is not for others to remove, or even to hear about by name.
    if (all.some((f) => folderLevel(r, f) < 2))
      throw bad("This project has folders in it that you cannot change, so you cannot delete it.", 403);
    await removeProject(DB, all);
    await log(DB, user, { action: "delete", name, project: true }, { kind: "folder", id });

    return;
  }
  await removeFolder(DB, id);
  await log(DB, user, { action: "delete", name }, { kind: "folder", id });
}
