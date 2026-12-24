import type { User } from "../auth";
import type { Reach } from "../access";
import { log } from "../events";
import { bad, changedOne } from "../http";
import { readMinutes, writeMinutes } from "../savedMinutes";
import { checkOpening, deleteForever, needFolder } from "../library";
import { applyFolderRules } from "../rules";
import { settleHighlights } from "../notes";
import { dropTranslated } from "../words";
import type { MeetingEdit, SegmentEdit, MinutesEdit } from "../../shared/contracts/meetings";
import * as repo from "./repository";

export async function changeMeeting(env: Env, reach: Reach, id: string, body: MeetingEdit) {
  const { folderId: to, title } = body;
  if (to) needFolder(reach, to, 2);
  const was = to === undefined ? null : await repo.location(env.DB, id);
  if (to !== undefined) {
    if (!was) throw bad("This meeting does not exist.", 404);
    checkOpening(reach, was, to);
  }
  changedOne(await repo.updateMeeting(env.DB, id, title ?? null, to));
  if (to && was?.from !== to)
    await applyFolderRules(env, id).catch((error) => console.error("Automations failed", id, error));
}
export async function editSegment(db: D1Database, id: string, idx: number, body: SegmentEdit) {
  const old = await repo.previousText(db, id, idx);
  changedOne(await repo.updateSegment(db, id, idx, body.text ?? null, body.speaker ?? null));
  if (body.text !== undefined && body.text !== old) {
    await settleHighlights(db, id);
    await dropTranslated(db, id, [idx]).run();
  }
}
export async function trashMeeting(env: Env, user: User, id: string) {
  if (await repo.activeBot(env.DB, id)) throw bad("Stop the recorder before deleting this meeting.", 409);
  const kept = await repo.trash(env.DB, id);
  if (kept.meta.changes) await log(env.DB, user, { action: "trash" }, { kind: "meeting", id });
  else await deleteForever(env, id);
}
export async function saveMinutes(db: D1Database, id: string, b: MinutesEdit) {
  const m = await readMinutes(db, id);
  const key = (b.language === undefined ? m?.minutesLanguage : b.language) as string | null;
  if (!m || m.rev !== b.rev || (key !== m.minutesLanguage && !Object.hasOwn(m.versions, key ?? "")))
    throw bad("Reload the latest minutes.", 409);
  const row = await writeMinutes(db, id, m, key ?? "", b.summary);
  if (!row)
    throw bad(
      "The minutes were changed elsewhere in the meantime. Reload the page to see the latest version.",
      409,
    );

  return row;
}
