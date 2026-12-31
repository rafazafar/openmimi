import { Fragment, useState } from "react";
import type { Rule } from "../shared/rules";
import { Failed } from "./AsyncState";
import { T, when } from "./prefs";
import { useApp } from "./store";
import { Empty, Icon, Tabs } from "./ui";
import { useRules } from "./automations/useRules";
import { useDescribe } from "./automations/useDescribe";
import { FlowDialog } from "./automations/FlowDialog";
import { SweepDialog } from "./automations/SweepDialog";
import { signs } from "./automations/rules";
import { RuleControls } from "./automations/RuleControls";

export function Automations() {
  const { show } = useApp(),
    [tab, setTab] = useState<"flow" | "sweep">("flow"),
    { list, problem, reload, save, toggle } = useRules(),
    { say, lost } = useDescribe();
  const shown = list?.filter((r) => r.body.kind === tab) ?? [],
    flows = tab === "flow";
  const edit = (r?: Rule) => {
    const onSave = save(r);
    const flow = r?.body.kind === "flow" ? { ...r, body: r.body } : undefined;
    const sweep = r?.body.kind === "sweep" ? { ...r, body: r.body } : undefined;
    show(flows ? <FlowDialog r={flow} onSave={onSave} /> : <SweepDialog r={sweep} onSave={onSave} />);
  };
  const add = (
    <button type="button" className="button primary" onClick={() => edit()}>
      <Icon n="plus" size={14} />
      {flows ? T("Create automation", "自動化を作成") : T("Create rule", "ルールを作成")}
    </button>
  );
  return (
    <div className="vocabulary rules">
      <Tabs
        value={tab}
        onChange={setTab}
        label={T("Kind of rule", "ルールの種類")}
        options={[
          ["flow", T("Automation rules", "自動化ルール")],
          ["sweep", T("Auto-deletion rules", "自動削除ルール")],
        ]}
      />
      <div className="library-bar">
        <p className="hint">
          {flows
            ? T(
                "Automations sort, translate and prepare records for you, as soon as they are transcribed or moved into a project or folder.",
                "文字起こしの完了時やプロジェクト・フォルダへの移動時に、記録を自動で整理・翻訳・準備します。",
              )
            : T(
                "Clear out old records once a day. Rules apply to the records you created. Starred records are never moved to the trash.",
                "古い記録を1日1回整理します。自分が作成した記録に適用されます。スター付きの記録がゴミ箱に移動されることはありません。",
              )}
        </p>
        {shown.length > 0 && add}
      </div>
      {problem && <Failed text={problem} retry={reload} />}
      {flows && shown.length > 0 && <h2>{T("Personal automation", "個人の自動化")}</h2>}
      {list &&
        (shown.length ? (
          <table>
            <thead>
              <tr>
                <th className="signs">
                  <span className="sr">{T("Kind", "種類")}</span>
                </th>
                <th>{flows ? T("Automation", "自動化") : T("Rule", "ルール")}</th>
                <th className="date">{T("Create time", "作成日時")}</th>
                <th className="state">{T("Status", "状態")}</th>
                <th className="operate">{T("Operate", "操作")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={r.enabled ? "" : "paused"}>
                  <td className="signs">
                    <span aria-hidden="true">
                      {signs(r.body).map((n, i) => (
                        <Fragment key={n}>
                          {i === 1 && <Icon n="right" size={10} />}
                          <i>
                            <Icon n={n} />
                          </i>
                        </Fragment>
                      ))}
                    </span>
                  </td>
                  <td className="what">
                    <b>{r.name}</b>
                    <small>{say(r)}</small>
                    {lost(r) && (
                      <small className="problem">
                        {r.body.kind === "sweep" || r.body.inside
                          ? T(
                              "The folder no longer exists, so this rule does nothing.",
                              "フォルダが存在しないため、このルールは実行されません。",
                            )
                          : T(
                              "The folder no longer exists, so records stay where they are.",
                              "フォルダが存在しないため、記録は移動されません。",
                            )}
                      </small>
                    )}
                  </td>
                  <td className="date">{when(r.createdAt)}</td>
                  <td className="state">
                    <span className={r.enabled ? "active" : ""}>
                      {r.enabled ? T("Active", "有効") : T("Inactive", "無効")}
                    </span>
                  </td>
                  <td className="operate">
                    <RuleControls r={r} edit={() => edit(r)} toggle={(on) => void toggle(r, on)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty
            art={flows ? "bolt" : "trash"}
            title={
              flows
                ? T("No automation rules yet", "自動化ルールはまだありません")
                : T("Nothing is deleted automatically", "自動で削除される記録はありません")
            }
            action={add}
          >
            {flows
              ? T(
                  "For example, move every record that mentions a client to that client’s folder.",
                  "例：取引先の名前が出てくる記録を、その取引先のフォルダに移動する。",
                )
              : T(
                  "Records and the trash are kept until someone deletes them.",
                  "記録とゴミ箱の中身は、誰かが削除するまで残ります。",
                )}
          </Empty>
        ))}
    </div>
  );
}
