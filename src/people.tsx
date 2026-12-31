import { SearchInput } from "./SearchInput";
import { useEffect, useMemo, useState } from "react";
import type { Level, Sharing } from "../shared/library";
import type { Person } from "../shared/accounts";
import { sharingApi } from "./api/sharing";
import { message, T } from "./prefs";
import { useApp } from "./store";
import { PublicShare } from "./PublicShare";
import { Dialog, Icon, IconButton, Select, Tabs } from "./ui";
import { InlineError } from "./AsyncState";

export function MemberSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <SearchInput
      value={value}
      onChange={onChange}
      placeholder={T("Search by name or email", "名前またはメールアドレスで検索")}
      label={T("Search members", "メンバーを検索")}
    />
  );
}

export const matchesPerson = (person: Person, words: string) =>
  `${person.name} ${person.email ?? ""}`.toLowerCase().includes(words);

/** Picks the same colour for a person every time. */
const tone = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 6;
export const pictureOf = (p: Person) =>
  p.picture === null ? null : `/api/people/${p.id}/picture?v=${p.picture}`;
export function Avatar({ person, size = 20 }: { person: Person | null | undefined; size?: number }) {
  const src = person && pictureOf(person),
    box = { width: size, height: size, fontSize: size * 0.48 };
  return src ? (
    <img className="avatar" src={src} alt="" style={box} />
  ) : (
    <span className={`avatar tone-${person ? tone(person.id) : 5}`} style={box} aria-hidden="true">
      {person ? [...person.name][0]?.toUpperCase() : <Icon n="people" size={size * 0.6} />}
    </span>
  );
}
/** A project contact has no associated workspace account. */
export function NameAvatar({ name, size = 24 }: { name: string; size?: number }) {
  const parts = name.normalize("NFKC").trim().split(/\s+/);
  const initials = [parts[0], parts.length > 1 ? parts.at(-1) : undefined]
    .map((part) => [...(part ?? "")][0])
    .join("")
    .toUpperCase();
  return (
    <span
      className={`avatar name-avatar tone-${tone(parts.join(" ").toLowerCase())}`}
      style={{ width: size, height: size, fontSize: size * (initials.length > 1 ? 0.4 : 0.48) }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}
export function Creator({ id }: { id: string | null }) {
  const { person } = useApp(),
    p = person(id);
  return p ? (
    <span className="creator" title={p.email ?? p.name}>
      <Avatar person={p} size={18} />
      <span>{p.name}</span>
    </span>
  ) : (
    <>--</>
  );
}
/** What to say when something needs to know who people are. */
export const needsAccounts = () =>
  T(
    "Needs personal accounts. Set up sign-in with Cloudflare Access.",
    "個人アカウントが必要です。Cloudflare Access のサインインを設定してください。",
  );

/** Scales a chosen picture down to a small square before it is sent. */
export async function squarePicture(file: File, side = 256): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error(T("This file is not a picture.", "このファイルは画像ではありません。"));
  });
  const canvas = document.createElement("canvas"),
    from = Math.min(image.width, image.height);
  canvas.width = canvas.height = side;
  canvas
    .getContext("2d")!
    .drawImage(image, (image.width - from) / 2, (image.height - from) / 2, from, from, 0, 0, side, side);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The picture could not be read."))), "image/png"),
  );
}

/** `contentType` is known for records only. `at` is the button it opens under. */
type Shared = {
  kind: "folders" | "meetings";
  id: string;
  name: string;
  contentType?: string;
  at?: Element | null;
};
export function ShareDialog(p: Shared) {
  const { session } = useApp(),
    [tab, setTab] = useState<"public" | "people">(
      p.kind === "meetings" && (!session.accounts || session.workspace?.publicLinks) ? "public" : "people",
    );
  const tabs =
    p.kind === "meetings" && session.accounts ? (
      <Tabs
        value={tab}
        onChange={setTab}
        label={T("Share", "共有")}
        options={[
          ["public", T("Share publicly", "公開で共有")],
          ["people", T("Share with members", "メンバーと共有")],
        ]}
      />
    ) : undefined;
  return tab === "public" ? (
    <PublicShare
      textOnly={p.contentType === "text/plain"}
      id={p.id}
      video={p.contentType?.startsWith("video/") ?? false}
      tabs={tabs}
      at={p.at}
    />
  ) : (
    <PeopleShare {...p} tabs={tabs} />
  );
}
function PeopleShare({ kind, id, name, tabs, at }: Shared & { tabs?: React.ReactNode }) {
  const { show, people, person, session, changed, say, folders } = useApp(),
    project = kind === "folders" && folders?.some((f) => f.id === id && f.root),
    [now, setNow] = useState<Sharing | null>(null),
    [problem, setProblem] = useState(""),
    [find, setFind] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let stale = false;
    sharingApi.sharing(kind, id).then(
      (s) => {
        if (!stale) setNow(s);
      },
      (e) => {
        if (!stale) setProblem(message(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [kind, id]);
  const me = session.me!.id,
    levels = [
      ["2", T("Can edit", "編集可")],
      ["1", T("Can view", "閲覧可")],
    ] as const;
  const change = async (job: Promise<unknown>) => {
    setBusy(true);
    setProblem("");
    try {
      await job;
      setNow(await sharingApi.sharing(kind, id));
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
      changed();
    }
  };
  const give = (who: string, level: Level) => change(sharingApi.share(kind, id, who, level));
  const words = find.trim().toLowerCase(),
    inside = new Set([now?.ownerId, ...(now?.people.map((p) => p.id) ?? [])]);
  const others = useMemo(
    () => people.filter((p) => !inside.has(p.id) && matchesPerson(p, words)),
    [people, words, now],
  );
  const mayClose = now !== null && (now.ownerId === null || now.ownerId === me),
    owner = person(now?.ownerId ?? null),
    limited = now !== null && now.ceiling < now.everyone;
  const row = (p: Person | undefined, right: React.ReactNode) =>
    p && (
      <li key={p.id}>
        <Avatar person={p} size={32} />
        <span>
          <b>
            {p.name}
            {p.id === me && T(" (you)", "（自分）")}
          </b>
          <small>{p.email}</small>
        </span>
        {right}
      </li>
    );
  return (
    <Dialog
      title={
        project
          ? T(`Members of “${name}”`, `「${name}」のメンバー`)
          : T(`Share “${name}”`, `「${name}」を共有`)
      }
      head={tabs}
      at={at}
      onClose={() => show(null)}
      onSubmit={() => {
        if (words && others[0]) {
          void give(others[0].id, 1);
          setFind("");
        }
      }}
      actions={
        <>
          <button
            type="button"
            className="button"
            onClick={() =>
              void navigator.clipboard
                .writeText(`${location.origin}/${kind === "folders" ? "folders" : "m"}/${id}`)
                .then(() => say(T("Link copied.", "リンクをコピーしました。")))
            }
          >
            <Icon n="link" />
            {T("Copy link", "リンクをコピー")}
          </button>
          <button type="button" className="button primary" onClick={() => show(null)}>
            {T("Done", "完了")}
          </button>
        </>
      }
    >
      <div className="share">
        <SearchInput
          value={find}
          onChange={setFind}
          placeholder={T("Add people by name or email", "名前またはメールアドレスで追加")}
          label={T("Add people", "ユーザーを追加")}
        />
        {words && (
          <ul className="found">
            {others.slice(0, 6).map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void give(p.id, 1);
                    setFind("");
                  }}
                >
                  <Avatar person={p} size={28} />
                  <span>
                    <b>{p.name}</b>
                    <small>{p.email}</small>
                  </span>
                  <Icon n="plus" />
                </button>
              </li>
            ))}
            {!others.length && (
              <li className="hint">
                {T(
                  "Nobody else matches. People appear here after they sign in for the first time.",
                  "該当するユーザーはいません。一度サインインしたユーザーがここに表示されます。",
                )}
              </li>
            )}
          </ul>
        )}
        <InlineError text={problem} />
        <h3>{project ? T("Members", "メンバー") : T("People with access", "アクセスできるユーザー")}</h3>
        {project && (
          <p className="hint">
            {T(
              "Members can open everything in the project, including what is added later. Someone you remove can still open their own recordings and records shared with them by name.",
              "メンバーは、今後追加されるものも含めてプロジェクト内のすべてにアクセスできます。メンバーから外しても、本人の記録と個別に共有された記録には引き続きアクセスできます。",
            )}
          </p>
        )}
        <ul aria-busy={!now || busy}>
          {row(owner, <small>{T("Owner", "オーナー")}</small>)}
          {now?.people.map((p) =>
            row(
              person(p.id),
              p.inherited ? (
                <small
                  title={T(
                    "Set on the project or a folder above",
                    "プロジェクトまたは上のフォルダで設定されています",
                  )}
                >
                  {p.level === 2 ? levels[0][1] : levels[1][1]} · {T("inherited", "継承")}
                </small>
              ) : (
                <>
                  <Select
                    aria-label={T("Access", "権限")}
                    value={String(p.level) as "1" | "2"}
                    options={levels}
                    onChange={(l) => void give(p.id, Number(l) as Level)}
                    disabled={busy}
                  />
                  <IconButton
                    icon="x"
                    size={14}
                    label={T("Remove", "削除")}
                    disabled={busy}
                    onClick={() => void give(p.id, 0)}
                  />
                </>
              ),
            ),
          )}
          {now && !owner && !now.people.length && (
            <li className="hint">
              {T("Nobody has been added by name.", "個別に追加されたユーザーはいません。")}
            </li>
          )}
        </ul>
        <h3>{T("General access", "全体のアクセス権")}</h3>
        <ul>
          <li>
            <span className={`general ${now?.everyone ? "" : "closed"}`}>
              <Icon n={now?.everyone ? "globe" : "lock"} />
            </span>
            <span>
              <b>{T("Everyone in the workspace", "ワークスペースの全員")}</b>
              <small>
                {limited
                  ? T(
                      "The project or a folder above allows less, so that applies.",
                      "プロジェクトまたは上のフォルダの設定が優先されます。",
                    )
                  : now?.everyone === 0
                    ? T("Only people with access can open it.", "アクセスできるユーザーだけが開けます。")
                    : T("Anyone who can sign in can open it.", "サインインできる人は誰でも開けます。")}
              </small>
            </span>
            {now && (
              <Select
                aria-label={T("Everyone in the workspace", "ワークスペースの全員")}
                value={String(now.everyone) as "0" | "1" | "2"}
                options={[...levels, ["0", T("No access", "アクセス不可")]]}
                disabled={!mayClose || busy}
                onChange={(l) => void change(sharingApi.shareAll(kind, id, Number(l) as Level))}
              />
            )}
          </li>
        </ul>
        {now && !mayClose && (
          <p className="hint">
            {T(
              "Only the owner can change general access.",
              "全体のアクセス権を変更できるのはオーナーだけです。",
            )}
          </p>
        )}
      </div>
    </Dialog>
  );
}
