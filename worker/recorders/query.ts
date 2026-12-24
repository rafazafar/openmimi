import { manifests } from "../../shared/recorders/catalog";
import { page } from "../../shared/recorders/http";
import { check, field, list, object } from "../../shared/recorders/normalize";
import type { Fields } from "../../shared/recorders/ports";
import type { Query, Selection } from "../../shared/recorders/types";
import type { Source } from "./config";

export function readQuery(s: Source, b: Fields): Query & { limit: number } {
  const manifest = manifests[s.provider];
  const kind = field(b.kind ?? manifest.defaultKind);
  check(kind === manifest.defaultKind || manifest.extraKinds?.includes(kind));
  const q = {
    kind,
    limit: b.limit == null ? 10 : Number(b.limit),
    start: b.start == null ? undefined : field(b.start),
    end: b.end == null ? undefined : field(b.end),
    tags: b.tags == null ? undefined : list(b.tags).map((v) => field(v)),
  };
  check(!q.tags?.length || manifest.tags, "Tag filtering unavailable.");
  check(!(q.start || q.end) || manifest.dates?.includes(kind), "Date filtering unavailable.");
  check(q.limit <= 20 && (!q.tags || q.tags.length <= 20));
  page(q);
  return q;
}
export function preferences(s: Source, input: unknown): Selection {
  const b = object(input ?? {});
  for (const k of ["audio", "summary", "transcript"]) check(b[k] === undefined || typeof b[k] === "boolean");
  check(b.summaryId == null || manifests[s.provider].summaryChoice, "Summary selection unavailable.");
  check(!b.audio || (manifests[s.provider].audioHosts && s.audioHosts.length), "Audio download unavailable.");
  return {
    audio: b.audio === true,
    transcript: b.transcript !== false,
    summary: b.summary !== false,
    summaryId: b.summaryId == null ? undefined : field(b.summaryId),
  };
}
