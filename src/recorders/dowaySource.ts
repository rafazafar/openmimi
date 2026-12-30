import type { Catalog, DowayImportEntry, Summary } from "../../shared/recorders/connections";
import type { DowayFile } from "../../shared/recorders/protocols/doway";
import { createConnection, recorderRequest } from "../api/recorders";

// The browser controls device access. The server receives the adapter choice
// without the Bluetooth device identifier, name or serial number.
export const dowayAccess = { unofficial: true, experimental: true } as const;

export function fileKey(file: Pick<DowayFile, "externalId" | "size">) {
  return file.externalId + ".mp3/" + file.size;
}

export type Imported = Map<string, Pick<DowayImportEntry, "id" | "folderId" | "inTrash">>;

export async function verifySaved(id: string, file: DowayFile, sha256: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const result = await recorderRequest<{ id: string; verified: boolean }>(
    "/doway/imports/" + encodeURIComponent(id) + "/verify",
    { filename: file.externalId + ".mp3", size: file.size, sha256 },
    AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  );
  return result.id === id && result.verified === true;
}

export async function dowayHistory(signal: AbortSignal) {
  const history: Imported = new Map();
  let cursor = "";
  do {
    signal.throwIfAborted();
    const page = await recorderRequest<{ items: DowayImportEntry[]; next?: string }>(
      "/doway/imports" + cursor,
    );
    for (const { id, folderId, filename, size, inTrash } of page.items) {
      const key = filename + "/" + size;
      if (!inTrash || !history.has(key)) history.set(key, { id, folderId, inTrash });
    }
    cursor = page.next ? "?after=" + encodeURIComponent(page.next) : "";
  } while (cursor);
  return history;
}

// Reuse the same source for all projects. Only create it after the user selects
// Import and the adapter verifies the complete MP3. Leave saved defaults intact.
export async function dowaySource(sources: Summary[], folder: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const matching = (source: Summary) =>
    source.paths.includes("doway-gatt") &&
    (source.managedBy === "user" || (source.folderId ?? "") === folder);
  const existing = sources.find(matching);
  if (existing) return existing;

  // Two tabs can open the picker before either one has imported a recording.
  async function create() {
    const { sources } = await recorderRequest<Catalog>("");
    signal.throwIfAborted();
    const found = sources.find(matching);
    if (found) return found;
    return (
      await createConnection({
        provider: "doway",
        label: "Doway",
        paths: ["doway-gatt"],
        options: dowayAccess,
      })
    ).connection;
  }
  return navigator.locks ? navigator.locks.request("openmimi-doway", { signal }, create) : create();
}
