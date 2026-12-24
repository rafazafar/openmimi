import { useEffect, useState } from "react";
import type { Owned, Resources as Data } from "../shared/resources";
import type { Person } from "../shared/accounts";
import { reportsApi } from "./api/reports";
import { Avatar } from "./people";
import { message, size, T } from "./prefs";
import { useApp } from "./store";
import { Dialog, Icon, Select } from "./ui";

export const recordCount = (n: number) => T(`${n} ${n === 1 ? "record" : "records"}`, `記録${n}件`);
export const folderCount = (n: number) =>
  T(`${n} ${n === 1 ? "project or folder" : "projects and folders"}`, `プロジェクト・フォルダ${n}件`);

function TransferDialog({ from, owned }: { from: Person; owned: Owned }) {
  const { people, session, show, say, changed } = useApp(),
    others = people.filter((p) => p.id !== from.id && p.id !== session.me?.id),
    [to, setTo] = useState(""),
    [keep, setKeep] = useState(false),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState("");
  const heir = others.find((p) => p.id === to);
  const send = async () => {
    if (!heir || busy) return;
    setBusy(true);
    setProblem("");
    try {
      const n = await reportsApi.transfer(from.id, heir.id, keep);
      show(null);
      say(
        T(
          `${recordCount(n.records)} and ${folderCount(n.folders)} now belong to ${heir.name}.`,
          `${recordCount(n.records)}と${folderCount(n.folders)}のオーナーを${heir.name}さんに変更しました。`,
        ),
      );
      changed();
    } catch (e) {
      setProblem(message(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={T(`Transfer everything ${from.name} owns`, `${from.name}さんの記録とフォルダを移管`)}
      onClose={() => show(null)}
      onSubmit={() => void send()}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!heir || busy}>
            {T("Transfer", "移管")}
          </button>
        </>
      }
    >
      <p>
        {T(
          `${recordCount(owned.records + owned.trash)} and ${folderCount(owned.folders)}, including private ones and those in the trash.`,
          `非公開のものとゴミ箱の中のものを含む、${recordCount(owned.records + owned.trash)}と${folderCount(owned.folders)}が対象です。`,
        )}
      </p>
      <label className="field">
        <span>{T("New owner", "新しいオーナー")}</span>
        <Select
          value={to}
          disabled={!others.length}
          options={[
            ["", T("Choose a person", "ユーザーを選択")],
            ...others.map((p) => [p.id, p.email ? `${p.name} (${p.email})` : p.name] as const),
          ]}
          onChange={setTo}
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
        <span>{T(`${from.name} can still edit them`, `${from.name}さんも引き続き編集できるようにする`)}</span>
      </label>
      <p className="hint">
        {T(
          "The new owner can open all of it. The transfer cannot be undone in one step, and it is written to the activity log. To transfer records to yourself, ask another admin.",
          "新しいオーナーは、すべての記録を開けるようになります。移管は一括で元に戻せず、操作ログに記録されます。自分への移管は、ほかの管理者に依頼してください。",
        )}
      </p>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

/** How much everyone owns, and a way to hand it on when somebody leaves. */
export function Resources() {
  const { version, session, person, show } = useApp(),
    [data, setData] = useState<Data | null>(null),
    [problem, setProblem] = useState(""),
    [find, setFind] = useState("");
  useEffect(() => {
    let stale = false;
    reportsApi.resources().then(
      (d) => {
        if (!stale) {
          setData(d);
          setProblem("");
        }
      },
      (e) => {
        if (!stale) setProblem(message(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [version]);
  const words = find.trim().toLowerCase(),
    rows =
      data?.people.flatMap((x) => {
        const p = person(x.id);
        return p && `${p.name} ${p.email}`.toLowerCase().includes(words) ? [{ ...x, p }] : [];
      }) ?? [],
    none = data?.unowned;
  const cells = (x: Owned) => (
    <>
      <td className="num">
        {x.records}
        {x.trash > 0 && <small>{T(`${x.trash} in trash`, `ゴミ箱に${x.trash}件`)}</small>}
      </td>
      <td className="num wide-only">{x.folders}</td>
      <td className="num wide-only">{size(x.bytes)}</td>
    </>
  );
  return (
    <div className="member-list resources">
      <p className="hint">
        {T(
          "What each person owns. You can hand it all to a colleague, for example when somebody leaves. You see only totals here, not what is private.",
          "各ユーザーが所有する記録とフォルダの合計です。退職などの際に、まとめて別のユーザーに移管できます。表示されるのは合計だけで、非公開の内容は表示されません。",
        )}
      </p>
      <label className="search">
        <Icon n="search" />
        <input
          type="search"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder={T("Search by name or email", "名前またはメールアドレスで検索")}
          aria-label={T("Search members", "メンバーを検索")}
        />
      </label>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {data && (
        <table>
          <thead>
            <tr>
              <th>{T("Owner", "オーナー")}</th>
              <th className="num">{T("Records", "記録")}</th>
              <th className="num wide-only">{T("Projects and folders", "プロジェクト・フォルダ")}</th>
              <th className="num wide-only">{T("Storage used", "録音の使用容量")}</th>
              <th>
                <span className="sr">{T("Transfer", "移管")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ p, ...x }) => {
              const empty = !x.records && !x.trash && !x.folders;
              return (
                <tr key={x.id}>
                  <td>
                    <span className="member">
                      <Avatar person={p} size={32} />
                      <span>
                        <b>
                          {p.name}
                          {x.id === session.me?.id && T(" (you)", "（自分）")}
                        </b>
                        <small>{p.email}</small>
                      </span>
                    </span>
                  </td>
                  {cells(x)}
                  <td>
                    <button
                      type="button"
                      className="button"
                      disabled={empty}
                      title={
                        empty ? T("There is nothing to transfer.", "移管するものはありません。") : undefined
                      }
                      aria-label={T(
                        `Transfer everything ${p.name} owns`,
                        `${p.name}さんの記録とフォルダを移管`,
                      )}
                      onClick={() => show(<TransferDialog from={p} owned={x} />)}
                    >
                      {T("Transfer", "移管")}
                    </button>
                  </td>
                </tr>
              );
            })}
            {none && !words && (none.records > 0 || none.trash > 0 || none.folders > 0) && (
              <tr>
                <td>
                  <span className="member">
                    <Avatar person={null} size={32} />
                    <span>
                      <b>{T("No owner", "オーナーなし")}</b>
                      <small>{T("Made before personal accounts", "個人アカウントの設定前に作成")}</small>
                    </span>
                  </span>
                </td>
                {cells(none)}
                <td />
              </tr>
            )}
          </tbody>
        </table>
      )}
      {data && !rows.length && <p className="hint">{T("Nobody matches.", "該当するメンバーはいません。")}</p>}
    </div>
  );
}
