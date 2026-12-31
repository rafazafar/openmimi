import { BUILT_IN } from "../shared/templates";
import { minutesApi } from "./api/minutes";
import { accountApi } from "./api/account";
import { TT } from "./prefs";
import { useResource } from "./useResource";
import { useApp } from "./store";

/** Custom templates and favourites, asked again whenever something changed. */
export function useTemplates() {
  const { version, session, attempt, refresh } = useApp(),
    { data: custom, error: problem, reload } = useResource(minutesApi.templates, { version }),
    favorites = session.me?.settings.favorites ?? [];
  const favor = (id: string, on: boolean) =>
    void attempt(async () => {
      await accountApi.changeMe({ favorites: on ? [...favorites, id] : favorites.filter((x) => x !== id) });
      await refresh();
    });
  function name(id: string) {
    const template = custom?.find((t) => t.id === id);
    if (template) return template.name;
    const builtIn = BUILT_IN.find((t) => t.id === id);
    return builtIn && TT(builtIn.name);
  }
  return { custom: custom ?? [], favorites, favor, problem, name, reload };
}
