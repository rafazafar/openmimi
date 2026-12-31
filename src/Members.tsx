import { useEffect, useState } from "react";
import type { Member, Role } from "../shared/accounts";
import { accountApi } from "./api/account";
import { Confirm } from "./Confirm";
import { Avatar } from "./people";
import { message, T, when } from "./prefs";
import { useApp } from "./store";
import { Icon, IconButton, Select } from "./ui";

/** Everyone who has signed in, and who of them runs the workspace. */
export function Members() {
  const { version, session, attempt, show } = useApp(),
    [list, setList] = useState<Member[] | null>(null),
    [problem, setProblem] = useState(""),
    [find, setFind] = useState("");
  useEffect(() => {
    let stale = false;
    accountApi.members().then(
      (m) => {
        if (!stale) {
          setList(m);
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
  const remove = (m: Member) =>
    show(
      <Confirm
        title={T(`Delete the account for ${m.email}?`, `${m.email} のアカウントを削除しますか？`)}
        action={T("Delete account", "アカウントを削除")}
        onYes={() =>
          void attempt(
            () => accountApi.deleteMember(m.id),
            T("Account deleted.", "アカウントを削除しました。"),
          )
        }
      >
        {T(
          "This permanently deletes personal settings, private templates, and connections. You will own their shared templates. To prevent a new account on the next sign-in, revoke access in Cloudflare Access first.",
          "個人設定、非公開テンプレート、接続を完全に削除します。共有テンプレートはあなたに移管します。次回のサインイン時に新しいアカウントが作成されないようにするには、先に Cloudflare Access でアクセスを取り消してください。",
        )}
      </Confirm>,
    );
  const words = find.trim().toLowerCase(),
    shown = list?.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(words)) ?? [];
  const names: Record<Role, string> = { admin: T("Admin", "管理者"), member: T("Member", "メンバー") };
  return (
    <div className="member-list accounts">
      <p className="hint">
        {T(
          "Cloudflare Access controls sign-in. Before you delete an account, transfer its records and folders in Settings > Resources.",
          "サインインは Cloudflare Access で管理します。アカウントを削除する前に、「設定」の「リソース」で記録とフォルダを移管してください。",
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
      {list && (
        <table>
          <thead>
            <tr>
              <th>{T("Name", "名前")}</th>
              <th className="wide-only">{T("Joined", "参加日")}</th>
              <th className="wide-only">{T("Records", "記録")}</th>
              <th>{T("Role", "役割")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id}>
                <td>
                  <span className="member">
                    <Avatar person={m} size={32} />
                    <span>
                      <b>
                        {m.name}
                        {m.id === session.me?.id && T(" (you)", "（自分）")}
                      </b>
                      <small>{m.email}</small>
                    </span>
                  </span>
                </td>
                <td className="wide-only">{when(m.joined).slice(0, 10)}</td>
                <td className="wide-only">{m.records}</td>
                <td>
                  <div className="member-actions">
                    {m.fixed || m.id === session.me?.id ? (
                      <span
                        title={
                          m.fixed
                            ? T("Set on the server", "サーバーで設定されています")
                            : T(
                                "Another admin can change your role.",
                                "自分の役割は、ほかの管理者が変更できます。",
                              )
                        }
                      >
                        {names[m.role]}
                      </span>
                    ) : (
                      <Select<Role>
                        aria-label={T(`Role of ${m.name}`, `${m.name} の役割`)}
                        value={m.role}
                        options={[
                          ["admin", names.admin],
                          ["member", names.member],
                        ]}
                        onChange={(role) =>
                          void attempt(
                            () => accountApi.setRole(m.id, role),
                            T("Role changed.", "役割を変更しました。"),
                          )
                        }
                      />
                    )}
                    {session.admin && session.firstAdmin && !m.fixed && m.id !== session.me?.id && (
                      <IconButton
                        icon="trash"
                        label={T(`Delete account for ${m.email}`, `${m.email} のアカウントを削除`)}
                        onClick={() => remove(m)}
                      />
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list && !shown.length && (
        <p className="hint">{T("Nobody matches.", "該当するメンバーはいません。")}</p>
      )}
    </div>
  );
}
