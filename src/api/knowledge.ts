import type { Command, Knowledge } from "../../shared/knowledge";
import { call, read } from "./transport";

export const knowledgeApi = {
  get: (id: string) => read<Knowledge>(`/projects/${id}/knowledge`),
  async change(id: string, command: Command, rev: number): Promise<Knowledge> {
    const response = await call(`/projects/${id}/knowledge`, "POST", { ...command, rev });
    return (await response.json()) as Knowledge;
  },
};
