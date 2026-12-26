import type { Fact } from "../shared/knowledge";
import { T } from "./prefs";

export function ReferenceFields({
  fact,
  edit,
  disabled,
}: {
  fact: Fact;
  edit: (next: Partial<Fact>) => void;
  disabled: boolean;
}) {
  return (
    <>
      <label className="field">
        <span>{T("Aliases and other spellings", "別名・表記の違い")}</span>
        <input
          defaultValue={fact.aliases?.join(", ")}
          disabled={disabled}
          placeholder={T("Separate with commas", "読点で区切って入力")}
          onChange={(e) => {
            const aliases = e.target.value
              .split(/[,、，]/)
              .map((s) => s.trim())
              .filter(Boolean);
            e.target.setCustomValidity(
              aliases.length > 10 || aliases.some((s) => s.length > 50)
                ? T(
                    "Use up to 10 aliases of 50 characters each.",
                    "別名は10件まで、各50文字以内で入力してください。",
                  )
                : "",
            );
            edit({ aliases });
          }}
        />
      </label>
      <label className="field">
        <span>{T("Pronunciation", "読み方")}</span>
        <input
          maxLength={100}
          disabled={disabled}
          value={fact.pronunciation ?? ""}
          onChange={(e) => edit({ pronunciation: e.target.value })}
        />
      </label>
    </>
  );
}
