import { useCallback, useState } from "react";
import { type Rule, type Sweep, SWEEP_DAYS } from "../../shared/rules";
import { rulesApi } from "../api/rules";
import { N, T } from "../prefs";
import { Failed } from "../AsyncState";
import { useResource } from "../useResource";
import { useApp } from "../store";
import { Dialog, Icon, Select } from "../ui";
import { type Save, span } from "./rules";
import { RulePlace } from "./RulePlace";

const NEW_SWEEP: Sweep = { kind: "sweep", what: "records", days: 90, folder: null };
export function SweepDialog({ r, onSave }: { r?: Rule<Sweep>; onSave: Save }) {
  const { show } = useApp(),
    [busy, setBusy] = useState(false),
    [b, setB] = useState<Sweep>(r?.body ?? NEW_SWEEP),
    [typed, setTyped] = useState<string | null>(r?.name ?? null),
    countQuery = useResource(useCallback(() => rulesApi.ruleCount(b, r?.id), [b, r?.id])),
    count = countQuery.loading || countQuery.error ? null : countQuery.data,
    records = b.what === "records";
  const name =
    typed ??
    (records
      ? T(`Trash records after ${span(b.days)}`, `${span(b.days)}後にゴミ箱へ移動`)
      : T(`Empty the trash after ${span(b.days)}`, `${span(b.days)}後にゴミ箱を空にする`));
  const ok = Boolean(name.trim()) && !busy;
  return (
    <Dialog
      wide
      onClose={() => show(null)}
      title={
        r
          ? T("Edit auto-deletion rule", "自動削除ルールを編集")
          : T("New auto-deletion rule", "自動削除ルールを作成")
      }
      onSubmit={async () => {
        if (!ok) return;
        setBusy(true);
        if (await onSave(name.trim(), b)) show(null);
        else setBusy(false);
      }}
      submit={{ label: r ? T("Save", "保存") : T("Create", "作成"), disabled: !ok }}
    >
      <label className="field">
        <span>{T("Name", "名前")}</span>
        <input
          autoFocus
          value={name}
          maxLength={80}
          placeholder={T("Name this rule", "ルールの名前")}
          onChange={(e) => setTyped(e.target.value)}
        />
      </label>
      <fieldset className="ways">
        <legend>{T("What to do", "実行する内容")}</legend>
        <label>
          <input
            type="radio"
            name="what"
            checked={records}
            onChange={() => setB({ ...b, what: "records" })}
          />
          <span>
            {T("Move old records to the trash", "古い記録をゴミ箱に移動")}
            <small>{T("They can be restored from there.", "ゴミ箱から元に戻せます。")}</small>
          </span>
        </label>
        <label>
          <input
            type="radio"
            name="what"
            checked={!records}
            onChange={() => setB({ ...b, what: "trash", folder: null })}
          />
          <span>
            {T("Empty the trash", "ゴミ箱を空にする")}
            <small>
              {T(
                "Deletes recordings, transcripts and minutes for good.",
                "録音、文字起こし、議事録を完全に削除します。",
              )}
            </small>
          </span>
        </label>
      </fieldset>
      <div className={records ? "pair" : ""}>
        <label className="field">
          <span>
            {records
              ? T("Older than", "作成からの経過日数")
              : T("In the trash longer than", "ゴミ箱に入れてからの日数")}
          </span>
          <Select
            value={String(b.days)}
            options={SWEEP_DAYS.map((d) => [String(d), span(d)] as const)}
            onChange={(d) => setB({ ...b, days: Number(d) })}
          />
        </label>
        {records && (
          <RulePlace
            value={b.folder}
            onChange={(folder) => setB({ ...b, folder })}
            label={T("Where", "対象の場所")}
            empty={T("Everywhere", "すべての場所")}
          />
        )}
      </div>
      {countQuery.error ? (
        <Failed text={countQuery.error} retry={countQuery.reload} />
      ) : (
        <p className={`notice ${records || !count ? "" : "bad"}`} role="status">
          <Icon n={records || !count ? "info" : "alert"} />
          {count === null
            ? T("Counting…", "確認しています…")
            : count === 0
              ? T(
                  "Nothing matches today. The rule runs once a day.",
                  "現在、対象の記録はありません。ルールは1日1回実行されます。",
                )
              : records
                ? T(
                    `${N(count, "record", "records", "")} will move to the trash tonight. The rule runs once a day.`,
                    `今夜、${count}件の記録がゴミ箱に移動されます。ルールは1日1回実行されます。`,
                  )
                : T(
                    `${N(count, "record", "records", "")} will be deleted for good tonight. This cannot be undone.`,
                    `今夜、${count}件の記録が完全に削除されます。元に戻すことはできません。`,
                  )}
        </p>
      )}
    </Dialog>
  );
}
