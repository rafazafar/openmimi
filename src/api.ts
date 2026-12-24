import type { Connection, Create, Edit, Issued, Rotation, Saved, Summary as RecorderSource } from "../shared/recorders/connections";
import { uploadRecording } from "../shared/recorders/bridge";
import type { NormalizedRecording } from "../shared/recorders/types";
import type { Analytics, Period } from "../shared/analytics";
import type { AskEvent, Chat, ChatItem } from "../shared/ask";
import type { CalendarChoice, CalendarProvider, CalendarView } from "../shared/calendar";
import type { Copied, Event, Group } from "../shared/events";
import type { Summary } from "../shared/minutes";
import type { BookmarkKind, Color } from "../shared/notes";
import type { Project } from "../shared/projects";
import type { Resources } from "../shared/resources";
import type { Flow, Rule, Sweep } from "../shared/rules";
import type { CustomTemplate } from "../shared/templates";
import type { Translation, VocabularyWord } from "../shared/words";
import { type Folder, type Language, type Level, type LinkChange, type Meeting, type MeetingListItem, type Member, PART_SIZE, type Person, type PublicLink, type Role, type Session, type Sharing, type UploadedPart, type Usage, type UserSettings, type View, type WorkspaceSettings } from "../shared/types";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}
/** Where the server is. Empty for the web app, which the server itself delivers. The browser extension sets it. */
let server = "";
export const setServer = (origin: string) => { server = origin; };
const unreachable = () => new ApiError("Could not reach the server. Check your connection.", 0);
async function call(path: string, method = "GET", body?: unknown, signal?: AbortSignal, headers?: Record<string, string>): Promise<Response> {
  const raw = body instanceof Blob;
  const res = await fetch(`${server}/api${path}`, {
    method, ...(path === "/recorders" || path.startsWith("/recorders/") ? { redirect: "error" } : {}), credentials: server ? "include" : "same-origin", body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    // Also tells Cloudflare Access to answer an expired sign-in with 401 instead of a redirect fetch cannot follow.
    headers: { ...headers, "x-requested-with": "XMLHttpRequest", ...(body === undefined || raw ? {} : { "content-type": "application/json" }) },
    signal: signal ?? (method === "GET" ? AbortSignal.timeout(10_000) : undefined),
    // The page moves on before a delete is confirmed, so let it finish even if the tab is closed.
    keepalive: method === "DELETE",
  }).catch(() => { throw unreachable(); });
  if (res.ok) return res;
  if (res.status === 401 && path !== "/login" && path !== "/session") window.dispatchEvent(new Event("signed-out"));
  const reply = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
  if (res.status === 401 && !reply?.error) throw new ApiError("Your sign-in has expired.", 401);
  throw new ApiError(reply?.error ?? `The server replied with an error (${res.status}).`, res.status, reply?.code);
}
/** Reading is safe to repeat, so a stalled connection gets a second try before anyone sees an error. */
async function read<T>(path: string, wait?: number): Promise<T> {
  const once = async () => { const res = await call(path, "GET", undefined, wait ? AbortSignal.timeout(wait) : undefined); return (await res.json().catch(() => { throw unreachable(); })) as T; };
  return once().catch((e) => { if (e instanceof ApiError && e.status === 0) return once(); throw e; });
}

/** A list of records: one of the views, or one folder, where null is outside any project. */
export type Where = { view: View } | { folder: string | null };
type Kind = "folders" | "meetings";
type NewTemplate = Pick<CustomTemplate, "name" | "sections" | "shared">;

export const api = {
  session: () => read<Session>("/session"),
  login: (password: string) => call("/login", "POST", { password }),
  logout: () => call("/logout", "POST"),
  usage: () => read<Usage>("/usage"),
  /** The server waits for each provider, so this may take longer than other reads. */
  calendar: (from: number, to: number) => read<CalendarView>(`/calendar?from=${from}&to=${to}`, 25_000),
  /** Where to go to allow access to a calendar. */
  connectCalendar: async (provider: CalendarProvider) => ((await (await call(`/calendar/${provider}/connect`, "POST")).json()) as { url: string }).url,
  /** The calendars in a connected account. null when it has to be connected again to see them. */
  calendars: (provider: CalendarProvider) => read<CalendarChoice[] | null>(`/calendar/${provider}/calendars`, 25_000),
  chooseCalendars: (provider: CalendarProvider, ids: string[]) => call(`/calendar/${provider}/calendars`, "PUT", { ids }),
  disconnectCalendar: (provider: CalendarProvider) => call(`/calendar/${provider}`, "DELETE"),
  /** Where to send sound for a live transcript. Works once. */
  live: async (language: Language) => ((await (await call("/live", "POST", { language })).json()) as { url: string }).url,
  /** Makes a record from a link. */
  fromLink: async (url: string, language: Language, folderId: string | null) => ((await (await call("/links", "POST", { url, language, folderId })).json()) as { id: string }).id,
  setLogo: (picture: Blob | null) => (picture ? call("/workspace/logo", "PUT", picture) : call("/workspace/logo", "DELETE")),
  rules: () => read<Rule[]>("/rules"),
  makeRule: (name: string, body: Flow | Sweep, enabled = true) => call("/rules", "POST", { name, body, enabled }),
  changeRule: (id: string, change: { name?: string; enabled?: boolean; body?: Flow | Sweep }) => call(`/rules/${id}`, "PATCH", change),
  removeRule: (id: string) => call(`/rules/${id}`, "DELETE"),
  /** How many records a deletion rule would take today. */
  ruleCount: async (body: Sweep, id?: string) => ((await (await call("/rules/count", "POST", { body, id })).json()) as { count: number }).count,
  analytics: (days: Period, mine: boolean) => read<Analytics>(`/analytics?days=${days}&offset=${-new Date().getTimezoneOffset()}${mine ? "&mine=1" : ""}`),
  search: (q: string) => read<MeetingListItem[]>(`/meetings?q=${encodeURIComponent(q)}`),
  list: (w: Where) => read<MeetingListItem[]>("view" in w ? `/meetings?view=${w.view}` : `/meetings?folder=${encodeURIComponent(w.folder ?? "none")}`),
  people: () => read<Person[]>("/people"),
  members: () => read<Member[]>("/members"),
  resources: () => read<Resources>("/resources"),
  transfer: async (from: string, to: string, keep: boolean) => (await (await call("/resources/transfer", "POST", { from, to, keep })).json()) as { records: number; folders: number },
  /** The activity log, newest first, from just before the entry `before`. */
  events: (filter: { group?: Group; user?: string }, before?: number, limit?: number) => read<{ events: Event[]; more: boolean }>(`/events?${new URLSearchParams(Object.entries({ ...filter, before, limit }).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])))}`),
  /** Notes in the activity log that somebody took a copy. The copy is made either way. */
  exported: (id: string, format: Copied) => void call(`/meetings/${id}/exports`, "POST", { format }).catch(() => undefined),
  setRole: (id: string, role: Role) => call(`/members/${id}/role`, "PUT", { role }),
  /** null puts a choice back to its default. */
  changeMe: (change: { name?: string } & { [K in keyof UserSettings]: UserSettings[K] | null }) => call("/me", "PATCH", change),
  setPicture: (picture: Blob | null) => (picture ? call("/me/picture", "PUT", picture) : call("/me/picture", "DELETE")),
  changeWorkspace: (change: Partial<WorkspaceSettings>) => call("/workspace", "PATCH", change),
  star: (kind: Kind, id: string, on: boolean) => call(`/${kind}/${id}/star`, on ? "PUT" : "DELETE"),
  sharing: (kind: Kind, id: string) => read<Sharing>(`/${kind}/${id}/sharing`),
  share: (kind: Kind, id: string, person: string, level: Level) => call(`/${kind}/${id}/sharing/${person}`, "PUT", { level }),
  shareAll: (kind: Kind, id: string, everyone: Level) => call(`/${kind}/${id}/sharing`, "PATCH", { everyone }),
  publicLink: (id: string) => read<PublicLink | null>(`/meetings/${id}/public`),
  /** Makes the link or changes it. What is left out stays as it was. */
  setPublicLink: async (id: string, change: LinkChange) => (await (await call(`/meetings/${id}/public`, "PUT", change)).json()) as PublicLink,
  removePublicLink: (id: string) => call(`/meetings/${id}/public`, "DELETE"),
  restore: (id: string) => call(`/trash/${id}/restore`, "POST"),
  removeForever: (id: string) => call(`/trash/${id}`, "DELETE"),
  folders: () => read<Folder[]>("/folders"),
  makeFolder: async (name: string, parentId: string | null, hidden: boolean) => (await (await call("/folders", "POST", { name, parentId, private: hidden })).json()) as { id: string },
  changeFolder: (id: string, change: { name?: string; parentId?: string | null }) => call(`/folders/${id}`, "PATCH", change),
  project: (id: string) => read<Project>(`/projects/${id}`),
  describe: async (id: string, p: Project) => ((await (await call(`/projects/${id}`, "PUT", p)).json()) as { rev: number }).rev,
  removeFolder: (id: string) => call(`/folders/${id}`, "DELETE"),
  move: (id: string, folderId: string | null) => call(`/meetings/${id}`, "PATCH", { folderId }),
  get: (id: string) => read<Meeting>(`/meetings/${id}`),
  rename: (id: string, title: string) => call(`/meetings/${id}`, "PATCH", { title }),
  nameSpeaker: (id: string, speaker: string, name: string) => call(`/meetings/${id}/speakers/${encodeURIComponent(speaker)}`, "PUT", { name }),
  editSegment: (id: string, idx: number, change: { text: string; speaker: string }) => call(`/meetings/${id}/segments/${idx}`, "PATCH", change),
  transcribe: (id: string, language: Language) => call(`/meetings/${id}/transcribe`, "POST", { language }),
  /** What is left out stays as it was for this record. */
  summarize: (id: string, how: { template?: string | null; language?: string | null }) => call(`/meetings/${id}/summarize`, "POST", how),
  saveMinutes: async (id: string, summary: Summary, rev: number, language: string | null) => (await (await call(`/meetings/${id}/summary`, "PUT", { summary, rev, language })).json()) as { rev: number },
  /** Changes many lines at once, and tells how many still read as `was`. */
  changeLines: async (id: string, lines: { idx: number; was: string; text: string }[]) => ((await (await call(`/meetings/${id}/lines`, "PUT", { lines })).json()) as { changed: number }).changed,
  /** Joins a line with the one above it, or all neighbouring lines by the same speaker. */
  merge: async (id: string, idx?: number) => ((await (await call(`/meetings/${id}/merge`, "POST", { idx })).json()) as { merged: number }).merged,
  kinds: () => read<BookmarkKind[]>("/bookmarks"),
  makeKind: (k: Omit<BookmarkKind, "id">) => call("/bookmarks", "POST", k),
  changeKind: (id: string, k: Omit<BookmarkKind, "id">) => call(`/bookmarks/${id}`, "PUT", k),
  removeKind: (id: string) => call(`/bookmarks/${id}`, "DELETE"),
  bookmark: async (id: string, kind: string, at: number, note?: string) => ((await (await call(`/meetings/${id}/bookmarks`, "POST", { kind, at, note })).json()) as { id: string }).id,
  changeBookmark: (id: string, item: string, change: { kind?: string; note?: string }) => call(`/meetings/${id}/bookmarks/${item}`, "PATCH", change),
  removeBookmark: (id: string, item: string) => call(`/meetings/${id}/bookmarks/${item}`, "DELETE"),
  highlight: (id: string, color: Color, parts: { idx: number; start: number; quote: string }[]) => call(`/meetings/${id}/highlights`, "POST", { color, parts }),
  changeHighlight: (id: string, item: string, color: Color) => call(`/meetings/${id}/highlights/${item}`, "PATCH", { color }),
  removeHighlight: (id: string, item: string) => call(`/meetings/${id}/highlights/${item}`, "DELETE"),
  comment: (id: string, c: { text: string; at?: number; quote?: string; parentId?: string }) => call(`/meetings/${id}/comments`, "POST", c),
  changeComment: (id: string, item: string, text: string) => call(`/meetings/${id}/comments/${item}`, "PATCH", { text }),
  removeComment: (id: string, item: string) => call(`/meetings/${id}/comments/${item}`, "DELETE"),
  attach: (id: string, file: File) => call(`/meetings/${id}/attachments?name=${encodeURIComponent(file.name)}`, "POST", file),
  detach: (id: string, item: string) => call(`/meetings/${id}/attachments/${item}`, "DELETE"),
  translation: (id: string, language: string) => read<Translation>(`/meetings/${id}/translations/${language}`),
  /** Fills the gaps or, with `again`, starts over. */
  translate: (id: string, language: string, again = false) => call(`/meetings/${id}/translations/${language}${again ? "?again=1" : ""}`, "POST"),
  removeTranslation: (id: string, language: string) => call(`/meetings/${id}/translations/${language}`, "DELETE"),
  words: () => read<VocabularyWord[]>("/vocabulary"),
  /** Tells how many of them were new. */
  addWords: async (words: string[]) => ((await (await call("/vocabulary", "POST", { words })).json()) as { added: number }).added,
  changeWord: (id: string, word: string) => call(`/vocabulary/${id}`, "PUT", { word }),
  removeWord: (id: string) => call(`/vocabulary/${id}`, "DELETE"),
  insights: (id: string) => call(`/meetings/${id}/insights`, "POST"),
  chats: (meeting: string | null) => read<ChatItem[]>(meeting ? `/chats?meeting=${meeting}` : "/chats"),
  chat: (id: string) => read<Chat>(`/chats/${id}`),
  removeChat: (id: string) => call(`/chats/${id}`, "DELETE"),
  /** Asks the AI, and reports the answer piece by piece. */
  ask: async (q: { question: string; chat?: string; meeting?: string; folder?: string; today: string }, onEvent: (e: AskEvent) => void, signal: AbortSignal) => {
    const reader = (await call("/ask", "POST", q, signal)).body!.pipeThrough(new TextDecoderStream()).getReader();
    let waiting = "", ended = false;
    for (;;) {
      const { done, value } = await reader.read().catch(() => { throw unreachable(); });
      if (done) break;
      const parts = (waiting + value).split("\n\n");
      waiting = parts.pop()!;
      for (const p of parts) { const e = JSON.parse(p.slice(6)) as AskEvent; ended ||= e.type === "done" || e.type === "error"; onEvent(e); }
    }
    if (!ended) throw unreachable();
  },
  templates: () => read<CustomTemplate[]>("/templates"),
  makeTemplate: (t: NewTemplate) => call("/templates", "POST", t),
  changeTemplate: (id: string, t: NewTemplate) => call(`/templates/${id}`, "PUT", t),
  removeTemplate: (id: string) => call(`/templates/${id}`, "DELETE"),
  /** Moves a record to the trash. */
  remove: (id: string) => call(`/meetings/${id}`, "DELETE"),
};

async function persist<T>(job: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await job(); }
    catch (e) {
      const permanent = e instanceof ApiError && e.status >= 400 && e.status < 500;
      if (permanent || attempt === 4) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

/** Uploads in 8 MB parts, three at a time, so a dropped connection costs one part and not the whole file. */
export async function upload(file: Blob, filename: string, language: Language, folderId: string | null, onProgress: (fraction: number) => void, onMade?: (id: string) => void, event?: { id: string; title: string }): Promise<string> {
  const { id } = (await (await call("/meetings", "POST", { filename, contentType: file.type, size: file.size, language, folderId, event })).json()) as { id: string };
  onMade?.(id);
  try {
    const count = Math.ceil(file.size / PART_SIZE), parts: UploadedPart[] = [];
    let next = 0;
    const worker = async () => {
      while (next < count) {
        const n = next++;
        parts[n] = await persist(async () => (await call(`/meetings/${id}/parts/${n + 1}`, "PUT", file.slice(n * PART_SIZE, (n + 1) * PART_SIZE))).json() as Promise<UploadedPart>);
        onProgress(parts.filter(Boolean).length / count);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    await persist(() => call(`/meetings/${id}/complete`, "POST", { parts }));
    return id;
  } catch (e) {
    await api.remove(id).catch(() => undefined);
    throw e;
  }
}

export async function recorderRequest<T>(path: string, body?: object) {
  return (await call("/recorders" + path, body ? "POST" : "GET", body)).json() as Promise<T>;
}
// A retry of the same in-memory recording must resume its upload reservation.
const recordingAttempts = new WeakMap<NormalizedRecording, string>();
export async function sendRecording(source: RecorderSource, recording: NormalizedRecording, progress: (fraction: number) => void) {
  const attempt = recordingAttempts.get(recording) ?? crypto.randomUUID();
  recordingAttempts.set(recording, attempt);
  const result = await uploadRecording((path, method, body, claim) => persist(() =>
    call(path, method, body, undefined, claim ? { "X-Recorder-Claim": claim } : undefined)),
    source.id, recording, { attempt, progress, expectedFolderId: source.folderId ?? null });
  if (result.status === "pending" || result.status === "failed" || result.status === "skipped") {
    throw new Error("Import incomplete. Please try again.");
  }
  return result;
}

const connections = "/recorders/connections";
async function manage<T>(suffix: string, method: string, body?: object, revision?: number): Promise<T> {
  const response = await call(connections + suffix, method, body, undefined, revision === undefined ? undefined : { "If-Match": `"${revision}"` });
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}
export const createConnection = (data: Create) => manage<Saved>("", "POST", data);
export const editConnection = (id: string, data: Edit) => manage<Saved>("/" + id, "PATCH", data);
export const testConnection = (id: string) => manage<{ ok: true; checked: "vendor" | "configuration"; connection: Connection }>("/" + id + "/test", "POST", {});
export const rotateWebhook = (s: Connection) => manage<Rotation>("/" + s.id + "/rotate-webhook", "POST", {}, s.revision);
export const issueBridge = (s: Connection) => manage<Issued>("/" + s.id + "/bridge-token", "POST", { replace: s.hasBridgeToken }, s.revision);
export const revokeBridge = (s: Connection) => manage<void>("/" + s.id + "/bridge-token", "DELETE", undefined, s.revision);
export const disconnect = (s: Connection) => manage<void>("/" + s.id, "DELETE", undefined, s.revision);
