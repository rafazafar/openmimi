import type { Rule } from "../../shared/rules";
import { rulesApi } from "../api/rules";
import { T } from "../prefs";
import { useResource } from "../useResource";
import { useApp } from "../store";
import type { Save } from "./rules";

export function useRules() {
  const { version, attempt } = useApp();
  const { data: list, setData, error: problem, reload } = useResource(rulesApi.rules, { version });
  const save =
    (r?: Rule): Save =>
    (name, body, enabled) =>
      attempt(
        () => (r ? rulesApi.changeRule(r.id, { name, body }) : rulesApi.makeRule(name, body, enabled)),
        T("Rule saved.", "ルールを保存しました。"),
      );
  async function toggle(r: Rule, enabled: boolean) {
    const display = (value: boolean) =>
      setData(
        (current) => current?.map((item) => (item.id === r.id ? { ...item, enabled: value } : item)) ?? null,
      );
    display(enabled);
    // Restore the previous state if the change fails, even if the next load fails too.
    if (!(await attempt(() => rulesApi.changeRule(r.id, { enabled })))) display(r.enabled);
  }
  return { list, problem, reload, save, toggle };
}
