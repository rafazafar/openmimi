import { useCallback } from "react";
import { knowledgeApi } from "./api/knowledge";
import { useResource } from "./useResource";

export function useKnowledge(id: string) {
  const load = useCallback(() => knowledgeApi.get(id), [id]);
  return useResource(load);
}
