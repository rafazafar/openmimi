import type { Summary } from "../../shared/minutes";
import type { CustomTemplate } from "../../shared/templates";
import { call, read } from "./transport";

type NewTemplate = Pick<CustomTemplate, "name" | "sections" | "shared">;

export const minutesApi = {
  /** What is left out stays as it was for this record. */
  summarize: (id: string, how: { template?: string | null; language?: string | null }) =>
    call(`/meetings/${id}/summarize`, "POST", how),
  saveMinutes: async (id: string, summary: Summary, rev: number, language: string | null) =>
    (await (await call(`/meetings/${id}/summary`, "PUT", { summary, rev, language })).json()) as {
      rev: number;
    },
  templates: () => read<CustomTemplate[]>("/templates"),
  makeTemplate: (t: NewTemplate) => call("/templates", "POST", t),
  changeTemplate: (id: string, t: NewTemplate) => call(`/templates/${id}`, "PUT", t),
  removeTemplate: (id: string) => call(`/templates/${id}`, "DELETE"),
};
