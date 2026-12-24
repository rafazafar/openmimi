import type { IngestResult, Manifest } from "../../shared/recorders/types";
import { oneMeeting, reach } from "../access";
import { ownerOf, type User } from "../auth";

export async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (v) => v.toString(16).padStart(2, "0")).join("");
}

export type Reservation = IngestResult & { claim?: string; partSize?: number };
export const identity = "user_id = ? AND provider = ? AND source_id = ? AND kind = ? AND external_id = ?";
export const fingerprint = (r: Manifest, folderId?: string) => digest([folderId, r]);
export async function accessible(db: D1Database, user: User, id: string) {
  const m = await oneMeeting(db, await reach(db, user), id);
  return m && !m.deletedAt && m.level === 2 && m.ownerId === ownerOf(user) ? m : null;
}
