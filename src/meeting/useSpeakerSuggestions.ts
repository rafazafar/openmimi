import { useResource } from "../useResource";
import { useCallback, useMemo } from "react";
import { accountApi } from "../api/account";
import { knowledgeApi } from "../api/knowledge";
import { T, usePrefs } from "../prefs";
import { useApp } from "../store";
import type { SpeakerSuggestion } from "../Transcript";

export function useSpeakerSuggestions(rootProjectId: string | null) {
  const { version, people } = useApp();
  const { lang } = usePrefs();
  const { data: known } = useResource(accountApi.speakerPeople, { version });
  const loadProject = useCallback(async () => {
    if (!rootProjectId) return null;
    const { entries } = await knowledgeApi.get(rootProjectId);
    return { id: rootProjectId, people: entries.filter((e) => e.kind === "person" && !e.dismissed) };
  }, [rootProjectId]);
  const { data: project } = useResource(loadProject, { version, enabled: !!rootProjectId });
  return useMemo<SpeakerSuggestion[]>(
    () => [
      ...(known ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        hint: p.meetings > 0 ? T(`${p.meetings} meetings`, `${p.meetings}件の記録`) : T("People", "話者"),
      })),
      ...(project?.id === rootProjectId ? project.people : []).map((e) => ({
        name: e.title,
        hint: T("Project", "プロジェクト"),
      })),
      ...people.map((p) => ({ name: p.name, hint: T("Member", "メンバー") })),
    ],
    [known, project, people, rootProjectId, lang],
  );
}
