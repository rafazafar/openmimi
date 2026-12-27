import type { Command, Knowledge, KnowledgeHit } from "../../shared/knowledge";
import { call, read } from "./transport";

export const knowledgeApi = {
  get: (id: string) => read<Knowledge>(`/projects/${id}/knowledge`),
  search: (q: string, project?: string) => {
    const params = new URLSearchParams({ q });
    if (project) params.set("project", project);
    return read<KnowledgeHit[]>(`/knowledge?${params}`);
  },
  async change(id: string, command: Command, rev: number): Promise<Knowledge> {
    const response = await call(`/projects/${id}/knowledge`, "POST", { ...command, rev });
    return (await response.json()) as Knowledge;
  },
};
