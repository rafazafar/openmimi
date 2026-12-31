import type { Summary } from "../../../shared/recorders/connections";
import type { IngestResult } from "../../../shared/recorders/types";

export type Report = {
  state: "queued" | "running" | "done" | "failed";
  result?: { items?: (IngestResult & { folderId?: string | null })[]; code?: string; next?: string } | null;
};
export function syncRequest(
  source: Pick<Summary, "id" | "audio" | "folderId">,
  audio: boolean,
  externalId?: string,
) {
  return {
    path: `/${source.id}/${externalId ? "pull" : "sync"}`,
    body: {
      externalId,
      ...(externalId ? { expectedFolderId: source.folderId ?? null } : {}),
      selection: { audio: !!source.audio && audio },
    },
  };
}
export async function waitForImport(
  read: () => Promise<Report>,
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 1500)),
) {
  for (let i = 0; i < 120; i++) {
    await pause();
    const report = await read();
    if (report.state === "failed") return { state: "failed", code: report.result?.code } as const;
    if (report.state === "done")
      return { state: "done", items: report.result?.items ?? [], more: !!report.result?.next } as const;
  }
  return { state: "background" } as const;
}
