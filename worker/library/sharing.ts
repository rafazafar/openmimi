import type { Level } from "../../shared/library";
import type { User } from "../auth";
import { log } from "../events";
import { bad, changedOne } from "../http";
import { setEveryone, setGrant } from "./repository";
export type Item = {
  kind: "folder" | "meeting";
  id: string;
  folderId: string | null;
  ownerId: string | null;
  level: number;
};

export async function shareWorkspace(db: D1Database, user: User, it: Item, everyone: Level) {
  const { kind } = it;
  if (it.ownerId ? it.ownerId !== user.id : it.level < 2)
    throw bad("Only the owner can change who has access.", 403);

  const { was, result } = await setEveryone(db, kind, it.id, user.id, everyone);
  changedOne(result);
  if (was !== everyone)
    await log(db, user, { action: "share", person: null, level: everyone }, { kind, id: it.id });
}
export async function shareWithPerson(DB: D1Database, user: User, it: Item, person: string, level: Level) {
  const { kind } = it;
  // Anyone may leave something that was shared with them.
  if (it.level < 2 && !(level === 0 && person === user.id))
    throw bad("You can view this but not share it.", 403);

  const { had, result } = await setGrant(DB, kind, it.id, person, level);
  if (result) changedOne(result);
  if ((had ?? 0) !== level) await log(DB, user, { action: "share", person, level }, { kind, id: it.id });

  return level > 0 && !had && person !== user.id;
}
