import type { Folder, Level, Sharing, View } from "../shared/library";
import type { MeetingListItem } from "../shared/meetings";
import type { User } from "./auth";

/*
 * Who may do what. A person's level on a record or folder is the higher of
 *   - what they were given: editing anything they own, or a grant, here or on any folder above, and
 *   - what everyone has: the lowest `everyone` found here and on the folders above.
 * So a private folder closes everything in it, and sharing something always works, however deep it sits.
 */
type FolderRow = {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
  updatedAt: number | null;
  ownerId: string | null;
  everyone: Level;
  granted: Level | null;
  starred: number;
};
type Place = { given: Level; everyone: Level };
export type Reach = {
  user: Pick<User, "id">;
  rows: Map<string, FolderRow>;
  places: Map<string, Place>;
  /** `places` for use inside SQL. */ sql: string;
};

const max = (...l: (Level | null)[]) => Math.max(0, ...l.map((x) => x ?? 0)) as Level,
  min = (...l: Level[]) => Math.min(...l) as Level;

export async function reach(db: D1Database, user: Pick<User, "id">): Promise<Reach> {
  const { results } = await db
    .prepare(
      `SELECT f.id, f.name, f.parent_id AS parentId, f.created_at AS createdAt, f.updated_at AS updatedAt, f.owner_id AS ownerId, f.everyone, g.level AS granted, s.user_id IS NOT NULL AS starred
     FROM folders f LEFT JOIN grants g ON g.folder_id = f.id AND g.user_id = ?1 LEFT JOIN stars s ON s.folder_id = f.id AND s.user_id = ?1 ORDER BY f.name COLLATE NOCASE`,
    )
    .bind(user.id)
    .all<FolderRow>();
  const rows = new Map(results.map((r) => [r.id, r])),
    places = new Map<string, Place>();
  const place = (id: string): Place => {
    const known = places.get(id);
    if (known) return known;
    const r = rows.get(id)!,
      up: Place = r.parentId && rows.has(r.parentId) ? place(r.parentId) : { given: 0, everyone: 2 };
    const p = {
      given: max(up.given, r.ownerId === user.id ? 2 : 0, r.granted),
      everyone: min(up.everyone, r.everyone),
    };
    places.set(id, p);
    return p;
  };
  for (const id of rows.keys()) place(id);
  return { user, rows, places, sql: JSON.stringify([...places].map(([id, p]) => [id, p.given, p.everyone])) };
}

export const folderLevel = (r: Reach, id: string): Level => {
  const p = r.places.get(id);
  return p ? max(p.given, p.everyone) : 0;
};
/** The write-time equivalent of folderLevel(...) === 2. An edit grant or
 * ownership on any ancestor suffices. Workspace edit access must cover the
 * entire path. Check inside the write in case access changed during upload. */
export function folderEditGuard(id: string, userId: string) {
  return {
    sql: `(WITH RECURSIVE path(id,parent_id,owner_id,everyone) AS (
      SELECT id,parent_id,owner_id,everyone FROM folders WHERE id=?
      UNION SELECT f.id,f.parent_id,f.owner_id,f.everyone FROM folders f JOIN path ON f.id=path.parent_id
    )
    SELECT max(p.owner_id IS ?)=1 OR max(coalesce(g.level,0))=2 OR min(p.everyone)=2
    FROM path p LEFT JOIN grants g ON g.folder_id=p.id AND g.user_id=?)`,
    args: [id, userId, userId],
  };
}
/** Ids of a folder and all folders in it, however deep. */
export function folderAndInside(r: Reach, id: string): string[] {
  const out = [id];
  for (const x of out)
    for (const f of r.rows.values()) if (f.parentId === x && !out.includes(f.id)) out.push(f.id);
  return out;
}

const NAME = "COALESCE(m.title, m.summary->>'title', m.filename)";
/** Joins every record to what this person may do with it. ?1 is the person, ?2 is Reach.sql. */
const FROM = `meetings m LEFT JOIN (SELECT value->>0 AS id, value->>1 AS given, value->>2 AS everyone FROM json_each(?2)) p ON p.id = m.folder_id
  LEFT JOIN grants g ON g.meeting_id = m.id AND g.user_id = ?1 LEFT JOIN stars s ON s.meeting_id = m.id AND s.user_id = ?1`;
const LEVEL =
  "max(iif(m.owner_id IS ?1, 2, 0), COALESCE(g.level, 0), COALESCE(p.given, 0), min(m.everyone, iif(m.folder_id IS NULL, 2, COALESCE(p.everyone, 0))))";
const COLS = `m.id, ${NAME} AS name, m.status, (SELECT COALESCE(phase,'joining') FROM jobs WHERE meeting=m.id AND state IN ('waiting','running') LIMIT 1) AS bot, m.duration, m.created_at AS createdAt, m.folder_id AS folderId, m.content_type AS contentType, m.language, m.deleted_at AS deletedAt,
  m.owner_id AS ownerId, m.everyone, ${LEVEL} AS level, s.user_id IS NOT NULL AS starred, g.level IS NOT NULL AND m.owner_id IS NOT ?1 AS given,
  EXISTS (SELECT 1 FROM public_links l JOIN workspace w ON w.key = 'publicLinks' AND w.value = 'true' WHERE l.meeting_id = m.id AND (l.expires_at IS NULL OR l.expires_at > unixepoch() * 1000)) AS isPublic`;

type Raw<T> = Omit<T, "starred" | "given" | "isPublic"> & {
  starred: number;
  given: number;
  isPublic: number;
};
const tidy =
  (r: Reach) =>
  <T extends { starred: number; given: number; isPublic: number; folderId: string | null }>(m: T) => ({
    ...m,
    starred: Boolean(m.starred),
    given: Boolean(m.given),
    isPublic: Boolean(m.isPublic),
    folderId: m.folderId && folderLevel(r, m.folderId) > 0 ? m.folderId : null,
  });

const VIEW: Record<View, string> = {
  recent: "m.deleted_at IS NULL",
  starred: "m.deleted_at IS NULL AND s.user_id IS NOT NULL",
  mine: "m.deleted_at IS NULL AND m.owner_id = ?1",
  shared: "m.deleted_at IS NULL AND g.level IS NOT NULL AND m.owner_id IS NOT ?1",
  trash: "m.deleted_at IS NOT NULL",
};
/** `folder: null` lists only what is outside any project. `under` also looks in the folders inside. */
export async function listMeetings(
  db: D1Database,
  r: Reach,
  what:
    | { view: View; project?: string | null }
    | { folder: string | null }
    | { under: string }
    | { find: string; from?: number; before?: number; offset?: number; folder?: string; speaker?: string },
): Promise<MeetingListItem[]> {
  const run = async (sql: string, ...more: unknown[]) =>
    (
      await db
        .prepare(sql)
        .bind(r.user.id, r.sql, ...more)
        .all<Raw<MeetingListItem>>()
    ).results.map(tidy(r));
  if ("view" in what) {
    // Apply the project to the whole view, before the 500-record limit.
    const project = what.project,
      filter =
        project === undefined
          ? ""
          : project === null
            ? " AND m.folder_id IS NULL"
            : " AND m.folder_id IN (SELECT value FROM json_each(?3))";
    return run(
      `SELECT ${COLS}, NULL AS match, NULL AS matchAt FROM ${FROM} WHERE ${VIEW[what.view]}${filter} AND ${LEVEL} >= ${what.view === "trash" ? 2 : 1} ORDER BY ${what.view === "trash" ? "m.deleted_at" : "m.created_at"} DESC LIMIT 500`,
      ...(typeof project === "string" ? [JSON.stringify(folderAndInside(r, project))] : []),
    );
  }
  if ("folder" in what && !("find" in what))
    return run(
      `SELECT ${COLS}, NULL AS match, NULL AS matchAt FROM ${FROM} WHERE m.deleted_at IS NULL AND m.folder_id IS ?3 AND ${LEVEL} > 0 ORDER BY m.created_at DESC LIMIT 500`,
      what.folder,
    );
  if ("under" in what)
    return run(
      `SELECT ${COLS}, NULL AS match, NULL AS matchAt FROM ${FROM} WHERE m.deleted_at IS NULL AND m.folder_id IN (SELECT value FROM json_each(?3)) AND ${LEVEL} > 0 ORDER BY m.created_at DESC LIMIT 500`,
      JSON.stringify(folderAndInside(r, what.under)),
    );
  // instr, not LIKE: D1 caps LIKE patterns at 50 bytes, which is only 16 Japanese characters.
  const snippet =
    what.offset === undefined
      ? "hit.text"
      : "substr(hit.text, max(1, instr(lower(hit.text), ?3) - 100), 500)";
  const folderIds = what.folder ? JSON.stringify(folderAndInside(r, what.folder)) : null,
    speakerQuery = what.speaker ? what.speaker.replace(/[A-Z]/g, (c) => c.toLowerCase()) : "";
  return run(
    `SELECT * FROM (SELECT ${COLS},
      ${snippet} AS match, hit.start AS matchAt, voice.name AS matchSpeaker,
      CASE WHEN ?3 <> '' THEN instr(lower(COALESCE(m.summary, '')), ?3) > 0 ELSE 0 END AS summaryHit
      FROM ${FROM}
      LEFT JOIN segments hit ON hit.meeting_id = m.id AND hit.idx = CASE WHEN ?3 <> '' THEN
        (SELECT idx FROM segments WHERE meeting_id = m.id AND instr(lower(text), ?3) ORDER BY idx LIMIT 1) END
      LEFT JOIN speakers voice ON voice.meeting_id = m.id AND voice.id = hit.speaker
      WHERE m.deleted_at IS NULL AND ${LEVEL} > 0
      AND (?8 IS NULL OR m.folder_id IN (SELECT value FROM json_each(COALESCE(?8, '[]'))))
      AND (?9 = '' OR EXISTS (SELECT 1 FROM speakers sp WHERE sp.meeting_id = m.id AND instr(lower(sp.name), ?9))))
    WHERE (?3 = '' OR match IS NOT NULL OR instr(lower(name), ?3) OR summaryHit) AND createdAt >= ?4 AND createdAt < ?5 ORDER BY createdAt DESC, id LIMIT ?6 OFFSET ?7`,
    what.find.replace(/[A-Z]/g, (c) => c.toLowerCase()),
    what.from ?? Number.MIN_SAFE_INTEGER,
    what.before ?? Number.MAX_SAFE_INTEGER,
    what.offset === undefined ? 100 : 21,
    what.offset ?? 0,
    folderIds,
    speakerQuery,
  ).then((rows) =>
    rows.map((row) => {
      const { summaryHit: _, ...rest } = row as MeetingListItem & { summaryHit?: number };
      return rest;
    }),
  );
}

/** The folders this person can open: projects first, by their latest update, then the folders in them by name. */
export async function visibleFolders(db: D1Database, r: Reach): Promise<Folder[]> {
  const { results } = await db
    .prepare(
      `SELECT m.folder_id AS id, max(COALESCE(m.updated_at, m.created_at)) AS at FROM ${FROM} WHERE m.deleted_at IS NULL AND m.folder_id IS NOT NULL AND ${LEVEL} > 0 GROUP BY m.folder_id`,
    )
    .bind(r.user.id, r.sql)
    .all<{ id: string; at: number }>();
  const records = new Map(results.map((x) => [x.id, x.at])),
    latest = new Map<string, number>(),
    open = [...r.rows.values()].filter((f) => folderLevel(r, f.id) > 0);
  // What changes in a folder also changes everything it sits in.
  for (const f of open) {
    const at = Math.max(f.updatedAt ?? 0, records.get(f.id) ?? 0);
    for (let up: FolderRow | undefined = f; up; up = up.parentId ? r.rows.get(up.parentId) : undefined)
      latest.set(up.id, Math.max(latest.get(up.id) ?? 0, at));
  }
  const all = open.map(({ granted, starred, ...f }) => ({
    ...f,
    updatedAt: latest.get(f.id) || f.createdAt,
    root: f.parentId === null,
    level: folderLevel(r, f.id),
    starred: Boolean(starred),
    given: granted !== null && f.ownerId !== r.user.id,
    // A folder shared out of a private project has nothing above it for the person it was shared with.
    parentId: f.parentId && folderLevel(r, f.parentId) > 0 ? f.parentId : null,
  }));
  return [
    ...all.filter((f) => f.root).sort((a, b) => b.updatedAt - a.updatedAt),
    ...all.filter((f) => !f.root),
  ];
}

/** One record as this person sees it, or null when they may not know it exists. */
export async function oneMeeting<T extends object>(
  db: D1Database,
  r: Reach,
  id: string,
  more = "",
): Promise<(Omit<MeetingListItem, "match"> & T) | null> {
  const m = await db
    .prepare(`SELECT ${COLS}${more} FROM ${FROM} WHERE m.id = ?3 AND ${LEVEL} > 0`)
    .bind(r.user.id, r.sql, id)
    .first<Raw<Omit<MeetingListItem, "match">> & T>();
  return m && (tidy(r)(m) as unknown as Omit<MeetingListItem, "match"> & T);
}

/** Names of the records that still exist, null where this person may not open them. */
export async function readableNames(
  db: D1Database,
  r: Reach,
  ids: string[],
): Promise<Map<string, { name: string | null; trashed: number }>> {
  const { results } = await db
    .prepare(
      `SELECT m.id, iif(${LEVEL} > 0, ${NAME}, NULL) AS name, m.deleted_at IS NOT NULL AS trashed FROM ${FROM} WHERE m.id IN (SELECT value FROM json_each(?3))`,
    )
    .bind(r.user.id, r.sql, JSON.stringify(ids))
    .all<{ id: string; name: string | null; trashed: number }>();
  return new Map(results.map((m) => [m.id, m]));
}

/** Everybody who can open a folder or record, for the share dialog. */
export async function sharing(
  db: D1Database,
  r: Reach,
  kind: "folder" | "meeting",
  id: string,
  folderId: string | null,
): Promise<Sharing> {
  const above: FolderRow[] = [];
  for (
    let f = folderId ? r.rows.get(folderId) : undefined;
    f && !above.includes(f);
    f = f.parentId ? r.rows.get(f.parentId) : undefined
  )
    above.push(f);
  const self = (await db
    .prepare(`SELECT owner_id AS ownerId, everyone FROM ${kind}s WHERE id = ?`)
    .bind(id)
    .first<{ ownerId: string | null; everyone: Level }>())!;
  const { results } = await db
    .prepare(
      `SELECT user_id AS id, level, ${kind}_id IS ?1 AS here FROM grants WHERE ${kind}_id = ?1 OR folder_id IN (SELECT value FROM json_each(?2))`,
    )
    .bind(id, JSON.stringify(above.map((f) => f.id)))
    .all<{ id: string; level: Level; here: number | null }>();
  const people = new Map<string, Sharing["people"][number]>();
  const add = (who: string, level: Level, inherited: boolean) => {
    const p = people.get(who);
    if (!p || level > p.level || (level === p.level && !inherited))
      people.set(who, { id: who, level, inherited });
  };
  for (const g of results) add(g.id, g.level, !g.here);
  for (const f of above) if (f.ownerId) add(f.ownerId, 2, true);
  if (self.ownerId) people.delete(self.ownerId);
  return {
    everyone: self.everyone,
    ceiling: folderId ? (r.places.get(folderId)?.everyone ?? 0) : 2,
    ownerId: self.ownerId,
    people: [...people.values()],
  };
}
