import type { AskEvent, Chat, ChatItem } from "../shared/ask";
import type { Summary } from "../shared/minutes";
import type { CustomTemplate } from "../shared/templates";
import { type Folder, type Language, type Level, type Meeting, type MeetingListItem, PART_SIZE, type Person, type Session, type Sharing, type UploadedPart, type Usage, type UserSettings, type View, type WorkspaceSettings } from "../shared/types";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const unreachable = () => new ApiError("Could not reach the server. Check your connection.", 0);
async function call(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<Response> {
  const raw = body instanceof Blob;
  const res = await fetch(`/api${path}`, {
    method, body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    // Also tells Cloudflare Access to answer an expired sign-in with 401 instead of a redirect fetch cannot follow.
    headers: { "x-requested-with": "XMLHttpRequest", ...(body === undefined || raw ? {} : { "content-type": "application/json" }) },
    signal: signal ?? (method === "GET" ? AbortSignal.timeout(10_000) : undefined),
    // The page moves on before a delete is confirmed, so let it finish even if the tab is closed.
    keepalive: method === "DELETE",
  }).catch(() => { throw unreachable(); });
  if (res.ok) return res;
  if (res.status === 401 && path !== "/login" && path !== "/session") window.dispatchEvent(new Event("signed-out"));
  const reply = (await res.json().catch(() => null)) as { error?: string } | null;
  if (res.status === 401 && !reply?.error) throw new ApiError("Your sign-in has expired.", 401);
  throw new ApiError(reply?.error ?? `The server replied with an error (${res.status}).`, res.status);
}
/** Reading is safe to repeat, so a stalled connection gets a second try before anyone sees an error. */
async function read<T>(path: string): Promise<T> {
  const once = async () => { const res = await call(path); return (await res.json().catch(() => { throw unreachable(); })) as T; };
  return once().catch((e) => { if (e instanceof ApiError && e.status === 0) return once(); throw e; });
}

/** A list of records: one of the views, or one folder, where null is the top level. */
export type Where = { view: View } | { folder: string | null };
type Kind = "folders" | "meetings";
type NewTemplate = Pick<CustomTemplate, "name" | "sections" | "shared">;

export const api = {
  session: () => read<Session>("/session"),
  login: (password: string) => call("/login", "POST", { password }),
  logout: () => call("/logout", "POST"),
  usage: () => read<Usage>("/usage"),
  search: (q: string) => read<MeetingListItem[]>(`/meetings?q=${encodeURIComponent(q)}`),
  list: (w: Where) => read<MeetingListItem[]>("view" in w ? `/meetings?view=${w.view}` : `/meetings?folder=${encodeURIComponent(w.folder ?? "none")}`),
  people: () => read<Person[]>("/people"),
  /** null puts a choice back to its default. */
  changeMe: (change: { name?: string } & { [K in keyof UserSettings]: UserSettings[K] | null }) => call("/me", "PATCH", change),
  setPicture: (picture: Blob | null) => (picture ? call("/me/picture", "PUT", picture) : call("/me/picture", "DELETE")),
  changeWorkspace: (change: Partial<WorkspaceSettings>) => call("/workspace", "PATCH", change),
  star: (kind: Kind, id: string, on: boolean) => call(`/${kind}/${id}/star`, on ? "PUT" : "DELETE"),
  sharing: (kind: Kind, id: string) => read<Sharing>(`/${kind}/${id}/sharing`),
  share: (kind: Kind, id: string, person: string, level: Level) => call(`/${kind}/${id}/sharing/${person}`, "PUT", { level }),
  shareAll: (kind: Kind, id: string, everyone: Level) => call(`/${kind}/${id}/sharing`, "PATCH", { everyone }),
  restore: (id: string) => call(`/trash/${id}/restore`, "POST"),
  removeForever: (id: string) => call(`/trash/${id}`, "DELETE"),
  folders: () => read<Folder[]>("/folders"),
  makeFolder: async (name: string, parentId: string | null, hidden: boolean) => (await (await call("/folders", "POST", { name, parentId, private: hidden })).json()) as { id: string },
  changeFolder: (id: string, change: { name?: string; parentId?: string | null }) => call(`/folders/${id}`, "PATCH", change),
  removeFolder: (id: string) => call(`/folders/${id}`, "DELETE"),
  move: (id: string, folderId: string | null) => call(`/meetings/${id}`, "PATCH", { folderId }),
  get: (id: string) => read<Meeting>(`/meetings/${id}`),
  rename: (id: string, title: string) => call(`/meetings/${id}`, "PATCH", { title }),
  nameSpeaker: (id: string, speaker: string, name: string) => call(`/meetings/${id}/speakers/${encodeURIComponent(speaker)}`, "PUT", { name }),
  editSegment: (id: string, idx: number, change: { text: string; speaker: string }) => call(`/meetings/${id}/segments/${idx}`, "PATCH", change),
  transcribe: (id: string, language: Language) => call(`/meetings/${id}/transcribe`, "POST", { language }),
  /** What is left out stays as it was for this record. */
  summarize: (id: string, how: { template?: string | null; language?: string | null }) => call(`/meetings/${id}/summarize`, "POST", how),
  saveMinutes: async (id: string, summary: Summary, rev: number) => (await (await call(`/meetings/${id}/summary`, "PUT", { summary, rev })).json()) as { rev: number },
  insights: (id: string) => call(`/meetings/${id}/insights`, "POST"),
  chats: (meeting: string | null) => read<ChatItem[]>(meeting ? `/chats?meeting=${meeting}` : "/chats"),
  chat: (id: string) => read<Chat>(`/chats/${id}`),
  removeChat: (id: string) => call(`/chats/${id}`, "DELETE"),
  /** Asks the AI, and reports the answer piece by piece. */
  ask: async (q: { question: string; chat?: string; meeting?: string; today: string }, onEvent: (e: AskEvent) => void, signal: AbortSignal) => {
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
export async function upload(file: Blob, filename: string, language: Language, folderId: string | null, onProgress: (fraction: number) => void): Promise<string> {
  const { id } = (await (await call("/meetings", "POST", { filename, contentType: file.type, size: file.size, language, folderId })).json()) as { id: string };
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
