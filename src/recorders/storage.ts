import { createStore, get, del, set, keys, delMany } from "idb-keyval";
import type { Inspection } from "./inspect";
import type { NormalizedRecording, IngestResult } from "../../shared/recorders/types";
import type { Language } from "../../shared/meetings";

export type Directory = FileSystemDirectoryHandle & {
  requestPermission(options: { mode: "read" }): Promise<PermissionState>;
};
export const picker = (
  window as Window & { showDirectoryPicker?: (opts: { mode: "read" }) => Promise<Directory> }
).showDirectoryPicker?.bind(window);
let store: ReturnType<typeof createStore> | undefined;
function db() {
  return (store ??= createStore("openmimi-recorder", "folders"));
}
export const scope = (owner: string, source: string) => JSON.stringify([owner, source]);
export async function forget(key: string) {
  await delMany(
    (await keys<string>(db())).filter((k) => k.startsWith(key)),
    db(),
  );
}
export async function remembered(key: string) {
  return get<Directory>(key, db());
}
export async function remember(key: string, dir?: Directory) {
  return dir ? set(key, dir, db()) : del(key, db());
}
export async function* walk(
  dir: FileSystemDirectoryHandle,
  signal: AbortSignal,
  path = "",
): AsyncGenerator<[File, string]> {
  for await (const handle of dir.values()) {
    signal.throwIfAborted();
    if (ignore(handle.name)) continue;
    if (handle.kind === "directory") yield* walk(handle, signal, path + handle.name + "/");
    else if (audio(handle.name)) yield [await handle.getFile(), path];
  }
}
const ignore = (s: string) => /^(\.|\$RECYCLE.BIN$|System Volume Information$|__MACOSX$)/i.test(s);
const audio = (s: string) => /\.(wav|mp3|wma|dss|ds2|m4a|aac|flac|ogg|opus|amr)$/i.test(s);
export function* filesOf(files: File[]): Generator<[File, string]> {
  for (const f of files) {
    if (f.webkitRelativePath && (!audio(f.name) || f.webkitRelativePath.split("/").some(ignore))) continue;
    yield [f, f.webkitRelativePath.slice(0, -f.name.length)];
  }
}
export type Entry = {
  file: File;
  path: string;
  info: Inspection;
  date: number;
  duplicate?: boolean;
  track?: string;
  result?: IngestResult;
  record?: NormalizedRecording;
};
export function group(rows: Entry[]) {
  const seen = new Set<string>(),
    groups = new Map<string, Entry[]>();
  for (const row of rows) {
    if ("problem" in row.info) continue;
    row.duplicate = seen.has(row.info.hash);
    seen.add(row.info.hash);
    const match = /^(.+?)[_-](MIX|STEREO|LR|TR\d+|TRACK\d+|MIC\d*|FRONT|REAR|SIDE|[LR])\.wav$/i.exec(
      row.file.name,
    );
    if (!match) continue;
    const key = row.path + match[1],
      items = groups.get(key) ?? [];
    items.push(row);
    groups.set(key, items);
  }
  for (const [key, items] of groups) if (items.length > 1) for (const item of items) item.track = key;
  return rows.sort((a, b) => b.date - a.date);
}
export function manifest(row: Entry, language: Language): NormalizedRecording {
  const { info, file } = row;
  if ("problem" in info) throw new Error("Invalid recording");
  return {
    provider: "storage",
    kind: "files",
    externalId: info.hash,
    createdAt: row.date,
    title:
      file.name
        .replace(/\.[^.]+$/, "")
        .trim()
        .slice(0, 200) || "Audio",
    language,
    duration: info.duration,
    segments: [],
    speakers: {},
    timed: false,
    summary: null,
    audio: { kind: "blob", blob: file, size: file.size, filename: file.name, contentType: info.type },
  };
}
export async function prior(key: string, hash: string) {
  return get<IngestResult>(key + hash, db());
}
export async function saveResult(key: string, hash: string, result: IngestResult) {
  await set(key + hash, { id: result.id, status: "existing" }, db());
}
async function duration(file: File, signal: AbortSignal): Promise<number | null> {
  const audio = new Audio(),
    url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve(Number.isFinite(audio.duration) ? audio.duration : null);
      };
      const timer = setTimeout(done, 3000);
      signal.addEventListener("abort", done);
      audio.onloadedmetadata = audio.onerror = done;
      audio.preload = "metadata";
      audio.src = url;
    });
  } finally {
    audio.onloadedmetadata = audio.onerror = null;
    audio.removeAttribute("src");
    audio.load();
    URL.revokeObjectURL(url);
  }
}
export async function scan(
  input: File[] | Directory,
  key: string | undefined,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  const worker = new Worker(new URL("./inspect.worker.ts", import.meta.url), { type: "module" });
  const rows: Entry[] = [];
  let cancel: (() => void) | undefined;
  const stop = () => {
    worker.terminate();
    cancel?.();
  };
  signal.addEventListener("abort", stop);
  try {
    for await (const [file, path] of Array.isArray(input) ? filesOf(input) : walk(input, signal)) {
      signal.throwIfAborted();
      progress(rows.length + 1);
      const info = await new Promise<Inspection>((resolve, reject) => {
        cancel = () => reject(signal.reason);
        worker.onmessage = (e) => resolve(e.data);
        worker.onerror = reject;
        worker.postMessage(file);
      });
      cancel = undefined;
      if ("problem" in info && info.problem === "removed") throw new Error("Disconnected");
      if ("hash" in info && info.duration === null) info.duration = await duration(file, signal);
      const result = key && "hash" in info ? await prior(key, info.hash).catch(() => undefined) : undefined;
      rows.push({ file, path, info, date: Math.min(file.lastModified || Date.now(), Date.now()), result });
    }
    return group(rows);
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
