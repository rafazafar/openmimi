import type { Analytics, Period } from "../../shared/analytics";
import type { Copied, Event, Group } from "../../shared/events";
import type { Resources } from "../../shared/resources";
import { type Usage } from "../../shared/library";
import { call, read } from "./transport";

export const reportsApi = {
  usage: () => read<Usage>("/usage"),
  analytics: (days: Period, mine: boolean) =>
    read<Analytics>(
      `/analytics?days=${days}&offset=${-new Date().getTimezoneOffset()}${mine ? "&mine=1" : ""}`,
    ),
  resources: () => read<Resources>("/resources"),
  transfer: async (from: string, to: string, keep: boolean) =>
    (await (await call("/resources/transfer", "POST", { from, to, keep })).json()) as {
      records: number;
      folders: number;
    },
  /** The activity log, newest first, from just before the entry `before`. */
  events: (filter: { group?: Group; user?: string }, before?: number, limit?: number) =>
    read<{ events: Event[]; more: boolean }>(
      `/events?${new URLSearchParams(Object.entries({ ...filter, before, limit }).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])))}`,
    ),
  /** Notes in the activity log that somebody took a copy. The copy is made either way. */
  exported: (id: string, format: Copied) =>
    void call(`/meetings/${id}/exports`, "POST", { format }).catch(() => undefined),
};
