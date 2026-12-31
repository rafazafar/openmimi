import type { Rule } from "../../shared/rules";
import { rulesApi } from "../api/rules";
import { Confirm } from "../Confirm";
import { T } from "../prefs";
import { Toggle } from "../SettingsControls";
import { useApp } from "../store";
import { IconButton } from "../ui";

export function RuleControls({
  r,
  edit,
  toggle,
}: {
  r: Rule;
  edit: () => void;
  toggle: (on: boolean) => void;
}) {
  const { show, attempt } = useApp();
  return (
    <span>
      <Toggle on={r.enabled} label={T(`Turn on ${r.name}`, `「${r.name}」をオンにする`)} onChange={toggle} />
      <IconButton icon="edit" size={16} label={T(`Edit ${r.name}`, `「${r.name}」を編集`)} onClick={edit} />
      <IconButton
        icon="trash"
        size={16}
        label={T(`Delete ${r.name}`, `「${r.name}」を削除`)}
        onClick={() =>
          show(
            <Confirm
              title={T(`Delete “${r.name}”?`, `「${r.name}」を削除しますか？`)}
              action={T("Delete", "削除")}
              onYes={() =>
                void attempt(() => rulesApi.removeRule(r.id), T("Rule deleted.", "ルールを削除しました。"))
              }
            >
              {T("Records it already changed stay as they are.", "すでに処理された記録はそのまま残ります。")}
            </Confirm>,
          )
        }
      />
    </span>
  );
}
