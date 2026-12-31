import { useDestinations } from "../projectChoices";
import { T } from "../prefs";
import { Select } from "../ui";
import { type Choice, withLost } from "./rules";

type Props = {
  value: string | null;
  onChange: (id: string | null) => void;
  label?: string;
  empty?: string;
  hint?: string;
};

export function RulePlace({
  value,
  onChange,
  label = T("Project or folder", "プロジェクト・フォルダ"),
  empty,
  hint,
}: Props) {
  const destinations = useDestinations("editable", { starredFirst: false });
  const list: Choice[] = [];
  if (empty || !value)
    list.push(["", empty ?? T("Choose a project or folder", "プロジェクト・フォルダを選択")]);
  for (const { id, path } of destinations.values()) list.push([id, path]);
  return (
    <label className="field">
      <span>{label}</span>
      <Select
        value={value ?? ""}
        options={withLost(list, value, T("Place no longer exists", "存在しない場所"))}
        onChange={(id) => onChange(id || null)}
      />
      {hint && <small>{hint}</small>}
    </label>
  );
}
