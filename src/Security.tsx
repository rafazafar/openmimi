import { type ReactNode, useEffect, useState } from "react";
import { type Event, EVENT_DAYS, EVENTS_AT_ONCE, type Group } from "../shared/events";
import type { Level } from "../shared/library";
import { reportsApi } from "./api/reports";
import { accountApi } from "./api/account";
import { saveTable } from "./Library";
import { Avatar, needsAccounts } from "./people";
import { formatName, message, T, when } from "./prefs";
import { folderCount, recordCount } from "./Resources";
import { adminsOnly, Row, Toggle } from "./SettingsControls";
import { useApp } from "./store";
import { Icon, Link, Select } from "./ui";

const groups = (): readonly (readonly [Group | "", string])[] => [
  ["", T("All activity", "すべての操作")],
  ["view", T("Views", "閲覧")],
  ["export", T("Exports", "書き出し")],
  ["share", T("Sharing", "共有")],
  ["delete", T("Deletions", "削除")],
  ["admin", T("Admin changes", "管理者の操作")],
];
const onOff = (v: unknown) => (v ? T("on", "オン") : T("off", "オフ"));
const access = (l: Level) =>
  [T("no access", "アクセス不可"), T("can view", "閲覧可"), T("can edit", "編集可")][l]!;

type Named = (id: string) => string;
function what({ what: w, target }: Event, name: Named): string {
  const folder = target?.kind === "folder";
  switch (w.action) {
    case "view":
      return T("Opened", "閲覧");
    case "visit":
      return T("Opened with the public link", "公開リンクから閲覧");
    case "assistant":
      return w.enabled
        ? T("Created an assistant key", "AI アシスタント用のキーを作成")
        : T("Revoked the assistant key", "AI アシスタント用のキーを無効化");
    case "export":
      if (w.format === "mcp") return T("Read by an AI assistant", "AI アシスタントが閲覧");
      return w.format === "copy"
        ? T("Copied the text", "テキストをコピー")
        : w.format === "map"
          ? T("Downloaded the mind map", "マインドマップをダウンロード")
          : w.format === "file"
            ? T("Downloaded an attachment", "添付ファイルをダウンロード")
            : w.format === "media"
              ? T("Downloaded the recording", "録音・録画をダウンロード")
              : T(`Downloaded as ${formatName(w.format)}`, `ダウンロード（${formatName(w.format)}）`);
    case "share":
      return w.person === null
        ? T(`Set access for everyone: ${access(w.level)}`, `全員のアクセス権を変更：${access(w.level)}`)
        : T(
            `Set access for ${name(w.person)}: ${access(w.level)}`,
            `${name(w.person)}のアクセス権を変更：${access(w.level)}`,
          );
    case "link":
      return w.state === "made"
        ? T("Created a public link", "公開リンクを作成")
        : w.state === "changed"
          ? T("Changed the public link", "公開リンクを変更")
          : T("Removed the public link", "公開リンクを削除");
    case "trash":
      return T("Moved to trash", "ゴミ箱に移動");
    case "restore":
      return T("Restored from trash", "ゴミ箱から復元");
    case "delete":
      return w.project
        ? T("Deleted the project", "プロジェクトを削除")
        : folder
          ? T("Deleted the folder", "フォルダを削除")
          : T("Deleted permanently", "完全に削除");
    case "deleteMember":
      return T("Deleted a member account", "メンバーのアカウントを削除");
    case "role":
      return w.role === "admin" ? T("Made an admin", "管理者に変更") : T("Made a member", "メンバーに変更");
    case "transfer":
      return T(
        `Transferred ${recordCount(w.records)} and ${folderCount(w.folders)} from ${name(target!.id)} to ${name(w.to)}${w.kept ? ", keeping access for the previous owner" : ""}`,
        `${name(target!.id)}の${recordCount(w.records)}と${folderCount(w.folders)}を${name(w.to)}に移管${w.kept ? "（以前のオーナーも編集可）" : ""}`,
      );
    case "setting":
      if (w.key === "knowledgeAuto")
        return T(
          `Turned automatic knowledge updates ${onOff(w.value)} for new projects`,
          `新規プロジェクトのナレッジの自動更新を${onOff(w.value)}に変更`,
        );
      return w.key === "publicLinks"
        ? T(`Turned public links ${onOff(w.value)}`, `公開リンクを${onOff(w.value)}に変更`)
        : w.key === "recordVideo"
          ? T(`Turned video recording ${onOff(w.value)}`, `オンライン会議の録画を${onOff(w.value)}に変更`)
          : w.key === "newRecords"
            ? T(
                `New records open to: ${w.value === "private" ? "only the creator" : "everyone"}`,
                `新しい記録のアクセス権：${w.value === "private" ? "作成者のみ" : "全員"}`,
              )
            : w.key === "name"
              ? T(`Renamed the workspace to “${w.value}”`, `ワークスペース名を「${w.value}」に変更`)
              : T("Changed the workspace logo", "ワークスペースのロゴを変更");
  }
}
function subject({ target: t, what: w }: Event, name: Named): string {
  if (!t) return "";
  if (t.kind === "person") return name(t.id);
  if (t.state === "hidden")
    return t.kind === "folder"
      ? T("Private project or folder", "非公開のプロジェクトまたはフォルダ")
      : T("Private record", "非公開の記録");
  return (
    t.name ??
    (w.action === "delete" ? w.name : null) ??
    (t.kind === "folder"
      ? T("Deleted project or folder", "削除されたプロジェクトまたはフォルダ")
      : T("Deleted record", "削除された記録"))
  );
}

function ActivityLog() {
  const { people, person, version, session, say } = useApp(),
    [group, setGroup] = useState<Group | "">(""),
    [user, setUser] = useState(""),
    [got, setGot] = useState<{ key: string; events: Event[]; more: boolean } | null>(null),
    [problem, setProblem] = useState(""),
    [busy, setBusy] = useState(false);
  const key = `${group}/${user}`,
    filter = { group: group || undefined, user: user || undefined },
    now = got?.key === key ? got : null;
  useEffect(() => {
    let stale = false;
    reportsApi.events(filter).then(
      (r) => {
        if (!stale) {
          setGot({ key, ...r });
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
  }, [key, version]);
  const name: Named = (id) => person(id)?.name ?? T("Unknown person", "不明なユーザー"),
    who = (e: Event) =>
      e.userId !== null
        ? e.userId === "everyone"
          ? T("Shared password", "共有パスワード")
          : name(e.userId)
        : e.what.action === "visit"
          ? T("Visitor", "外部の閲覧者")
          : T("Automation", "自動化");
  const more = async () => {
    setBusy(true);
    try {
      const r = await reportsApi.events(filter, now!.events.at(-1)!.id);
      setGot((g) => (g?.key === key ? { key, events: [...g.events, ...r.events], more: r.more } : g));
    } catch (e) {
      say(message(e), true);
    } finally {
      setBusy(false);
    }
  };
  const download = async () => {
    setBusy(true);
    try {
      const all: Event[] = [];
      for (let more = true; more;) {
        const r = await reportsApi.events(filter, all.at(-1)?.id, EVENTS_AT_ONCE);
        all.push(...r.events);
        more = r.more;
      }
      saveTable(T("Activity log", "操作ログ"), [
        [
          T("Time", "日時"),
          T("Person", "ユーザー"),
          T("Email", "メールアドレス"),
          T("Activity", "操作"),
          T("Record, project, folder or person", "対象"),
          "ID",
        ],
        ...all.map((e) => [
          new Date(e.at).toISOString(),
          who(e),
          person(e.userId)?.email ?? "",
          what(e, name),
          subject(e, name),
          e.target?.id ?? "",
        ]),
      ]);
    } catch (e) {
      say(message(e), true);
    } finally {
      setBusy(false);
    }
  };
  const about = (e: Event): ReactNode =>
    e.target?.state === "open" && e.target.kind !== "person" ? (
      <Link to={`/${e.target.kind === "folder" ? "folders" : "m"}/${e.target.id}`}>{subject(e, name)}</Link>
    ) : (
      subject(e, name)
    );
  return (
    <div className="activity">
      <p className="hint">
        {T(
          `Who opened, exported, shared or deleted what in the last ${EVENT_DAYS} days. Names of records you cannot open stay hidden. People opening their own records are not listed.`,
          `過去${EVENT_DAYS}日間の閲覧、書き出し、共有、削除などの操作です。アクセス権のない記録の名前は表示されません。自分の記録の閲覧は記録されません。`,
        )}
      </p>
      <div className="library-bar">
        <Select<Group | "">
          aria-label={T("Activity", "操作")}
          value={group}
          options={groups()}
          onChange={setGroup}
        />
        {session.accounts && (
          <Select
            aria-label={T("Person", "ユーザー")}
            value={user}
            options={[["", T("Everyone", "全員")], ...people.map((p) => [p.id, p.name] as const)]}
            onChange={setUser}
          />
        )}
        <button
          type="button"
          className="button"
          disabled={busy || !now?.events.length}
          onClick={() => void download()}
        >
          <Icon n="download" />
          {T("Export to CSV", "CSVに書き出す")}
        </button>
      </div>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {now &&
        (now.events.length ? (
          <table>
            <thead>
              <tr>
                <th className="date">{T("Time", "日時")}</th>
                <th>{T("Person", "ユーザー")}</th>
                <th>{T("Activity", "操作")}</th>
              </tr>
            </thead>
            <tbody>
              {now.events.map((e) => (
                <tr key={e.id}>
                  <td className="date">{when(e.at)}</td>
                  <td>
                    <span className="member">
                      {e.userId !== null && person(e.userId) && (
                        <Avatar person={person(e.userId)} size={24} />
                      )}
                      <span>{who(e)}</span>
                    </span>
                  </td>
                  <td>
                    <b>{what(e, name)}</b>
                    {e.target && e.what.action !== "transfer" && <small>{about(e)}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="none">{T("Nothing here yet.", "操作はまだありません。")}</p>
        ))}
      {now?.more && (
        <button type="button" className="button" disabled={busy} onClick={() => void more()}>
          {T("Show more", "さらに表示")}
        </button>
      )}
    </div>
  );
}

/** Why somebody may not see what others did, or undefined when they may. */
export const whyNoLog = (s: { accounts: boolean; admin: boolean; firstAdmin: boolean }) =>
  s.accounts && !s.firstAdmin
    ? needsFirstAdmin()
    : !s.admin
      ? T("Only an admin can open this.", "開けるのは管理者だけです。")
      : undefined;
export const needsFirstAdmin = () =>
  T(
    "Set ADMIN_EMAIL on the server first, so that it is clear who the admins are.",
    "先にサーバーで ADMIN_EMAIL を設定して、管理者を決めてください。",
  );

export function Security() {
  const { session, attempt, refresh } = useApp(),
    space = session.workspace!,
    off = whyNoLog(session);
  const change = (c: Parameters<typeof accountApi.changeWorkspace>[0]) =>
    void attempt(
      async () => {
        await accountApi.changeWorkspace(c);
        await refresh();
      },
      T("Saved.", "保存しました。"),
    );
  return (
    <>
      <Row
        name={T("Sign-in method", "サインイン方法")}
        hint={
          session.access
            ? T(
                "Who can sign in, and rules such as two-step login, are set in Cloudflare Access.",
                "サインインできる人や2段階認証などのルールは、Cloudflare Access で設定します。",
              )
            : T(
                "Everyone who has the password can read, edit and delete every record.",
                "パスワードを知っている人は誰でも、すべての記録を閲覧・編集・削除できます。",
              )
        }
      >
        <span>{session.access ? "Cloudflare Access" : T("Shared password", "共有パスワード")}</span>
      </Row>
      <Row
        name={T("Who can open new records", "新しい記録にアクセスできるユーザー")}
        off={!session.accounts}
        why={needsAccounts()}
        hint={T(
          "Applies to records made from now on. What is in a private project always stays private.",
          "今後作成する記録に適用されます。非公開プロジェクトの中は常に非公開です。",
        )}
      >
        <Select
          aria-label={T("Who can open new records", "新しい記録にアクセスできるユーザー")}
          disabled={!session.accounts || !session.admin}
          value={space.newRecords}
          options={[
            ["everyone", T("Everyone in the workspace", "ワークスペースの全員")],
            ["private", T("Only the creator", "作成者のみ")],
          ]}
          onChange={(newRecords) => change({ newRecords })}
        />
      </Row>
      <Row
        name={T("Public links", "公開リンク")}
        hint={T(
          "Allow public links for individual recordings. Turning this off closes every link.",
          "記録ごとに公開リンクを作成できます。オフにすると、すべての公開リンクが無効になります。",
        )}
      >
        <Toggle
          on={space.publicLinks}
          label={T("Public links", "公開リンク")}
          why={adminsOnly()}
          onChange={session.admin ? (publicLinks) => change({ publicLinks }) : undefined}
        />
      </Row>
      <h2>{T("Activity log", "操作ログ")}</h2>
      {off ? <p className="hint">{off}</p> : <ActivityLog />}
    </>
  );
}
