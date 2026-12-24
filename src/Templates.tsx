import { type ReactNode, useEffect, useState } from "react";
import {
  BUILT_IN,
  type CustomTemplate,
  type GroupId,
  GROUPS,
  MAX_SECTIONS,
  type TemplateSection,
} from "../shared/templates";
import { minutesApi } from "./api/minutes";
import { accountApi } from "./api/account";
import { Confirm } from "./Confirm";
import { needsAccounts } from "./people";
import { message, T, TT } from "./prefs";
import { useApp } from "./store";
import { Dialog, Empty, Icon, IconButton, type IconName, Select, Star } from "./ui";

/** Custom templates and favourites, asked again whenever something changed. */
export function useTemplates() {
  const { version, session, attempt, refresh } = useApp(),
    [custom, setCustom] = useState<CustomTemplate[]>([]),
    [problem, setProblem] = useState(""),
    favorites = session.me?.settings.favorites ?? [];
  useEffect(() => {
    let stale = false;
    minutesApi.templates().then(
      (t) => {
        if (!stale) {
          setCustom(t);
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
  const favor = (id: string, on: boolean) =>
    void attempt(async () => {
      await accountApi.changeMe({ favorites: on ? [...favorites, id] : favorites.filter((x) => x !== id) });
      await refresh();
    });
  return { custom, favorites, favor, problem };
}

type Shown = { id: string; name: string; sections: TemplateSection[]; custom?: CustomTemplate };
const builtIn = (b: (typeof BUILT_IN)[number]): Shown => ({
  id: b.id,
  name: TT(b.name),
  sections: b.sections.map((s) => ({ heading: TT(s.heading), ask: TT(s.ask) })),
});
const ICONS: Record<GroupId, IconName> = {
  basic: "template",
  sales: "target",
  people: "people",
  tech: "screen2",
  consulting: "comment",
  marketing: "send",
  learning: "book",
};
type Shelf = "favorites" | "private" | "workspace" | GroupId;

export function TemplateLibrary() {
  const { show, session, attempt } = useApp(),
    { custom, favorites, favor, problem } = useTemplates(),
    [shelf, setShelf] = useState<Shelf>("basic"),
    [find, setFind] = useState("");
  const mine = (t: CustomTemplate) => t.ownerId === (session.accounts ? session.me!.id : null),
    all: Shown[] = [
      ...custom.map((t) => ({ id: t.id, name: t.name, sections: t.sections, custom: t })),
      ...BUILT_IN.map(builtIn),
    ],
    q = find.trim().toLowerCase();
  const on = (s: Shelf): Shown[] =>
    s === "favorites"
      ? all.filter((t) => favorites.includes(t.id))
      : s === "private"
        ? all.filter((t) => t.custom && !t.custom.shared)
        : s === "workspace"
          ? all.filter((t) => t.custom?.shared)
          : BUILT_IN.filter((b) => b.group === s).map(builtIn);
  const shown = q
    ? all.filter((t) => `${t.name} ${t.sections.map((s) => s.heading).join(" ")}`.toLowerCase().includes(q))
    : on(shelf);
  const edit = (from?: Shown, id?: string) =>
    show(
      <TemplateEditor
        from={from}
        mayHide={session.accounts}
        onSave={(t) =>
          attempt(
            () => (id ? minutesApi.changeTemplate(id, t) : minutesApi.makeTemplate(t)),
            T("Template saved.", "テンプレートを保存しました。"),
          ).then((ok) => {
            if (ok && !id) setShelf(t.shared ? "workspace" : "private");
          })
        }
      />,
    );
  const open = (t: Shown) =>
    show(
      <TemplateView
        t={t}
        mine={Boolean(t.custom && mine(t.custom))}
        onCopy={() =>
          edit({ ...t, id: "", name: T(`${t.name} (copy)`, `${t.name}のコピー`), custom: undefined })
        }
        onEdit={() => edit(t, t.id)}
        onDelete={() =>
          show(
            <Confirm
              title={T(`Delete “${t.name}”?`, `「${t.name}」を削除しますか？`)}
              action={T("Delete", "削除")}
              onYes={() =>
                void attempt(
                  () => minutesApi.removeTemplate(t.id),
                  T("Template deleted.", "テンプレートを削除しました。"),
                )
              }
            >
              {T(
                "Minutes already generated with it stay as they are.",
                "このテンプレートで生成済みの議事録はそのまま残ります。",
              )}
            </Confirm>,
          )
        }
      />,
    );
  const names: Record<"favorites" | "private" | "workspace", [string, IconName, string]> = {
    favorites: [
      T("Favorites", "お気に入り"),
      "star",
      T(
        "Favorites come first when you choose a template.",
        "お気に入りは、テンプレートを選ぶときに先頭に表示されます。",
      ),
    ],
    private: [
      T("Private", "自分用"),
      "lock",
      T("Only you can see and use these.", "自分だけが表示・使用できます。"),
    ],
    workspace: [
      T("Workspace", "ワークスペース"),
      "people",
      T("Everyone in the workspace can use these.", "ワークスペースの全員が使用できます。"),
    ],
  };
  const title = q
      ? T("Search results", "検索結果")
      : shelf in names
        ? names[shelf as keyof typeof names][0]
        : TT(GROUPS[shelf as GroupId].name),
    hint = q
      ? ""
      : shelf in names
        ? names[shelf as keyof typeof names][2]
        : TT(GROUPS[shelf as GroupId].hint);
  const tab = (id: Shelf, icon: IconName, name: string) => (
    <button
      key={id}
      type="button"
      className="nav-item"
      aria-current={!q && id === shelf ? "page" : undefined}
      onClick={() => {
        setShelf(id);
        setFind("");
      }}
    >
      <Icon n={icon} />
      <span>{name}</span>
    </button>
  );
  const picker = [
    ["favorites", names.favorites[0]],
    ...(session.accounts ? [["private", names.private[0]] as const] : []),
    ["workspace", names.workspace[0]],
    ...(Object.keys(GROUPS) as GroupId[]).map((g) => [g, TT(GROUPS[g].name)] as const),
  ] as (readonly [Shelf, string])[];
  return (
    <div className="library">
      <nav aria-label={T("Template groups", "テンプレートの分類")}>
        {tab("favorites", names.favorites[1], names.favorites[0])}
        <p>{T("Custom templates", "カスタムテンプレート")}</p>
        {session.accounts && tab("private", names.private[1], names.private[0])}
        {tab("workspace", names.workspace[1], names.workspace[0])}
        <p>{T("Default templates", "標準テンプレート")}</p>
        {(Object.keys(GROUPS) as GroupId[]).map((g) => tab(g, ICONS[g], TT(GROUPS[g].name)))}
      </nav>
      <div>
        <div className="library-bar">
          <span className="phone-only">
            <Select
              aria-label={T("Template groups", "テンプレートの分類")}
              value={shelf}
              options={picker}
              onChange={(s) => {
                setShelf(s);
                setFind("");
              }}
            />
          </span>
          <label className="search">
            <Icon n="search" />
            <input
              type="search"
              placeholder={T("Search", "検索")}
              aria-label={T("Search templates", "テンプレートを検索")}
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
          </label>
          <button type="button" className="button primary" onClick={() => edit()}>
            <Icon n="plus" size={14} />
            {T("Create template", "テンプレートを作成")}
          </button>
        </div>
        <h2>{title}</h2>
        {hint && <p className="hint">{hint}</p>}
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
        {shown.length ? (
          <ul className="template-cards">
            {shown.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => open(t)}>
                  <b>{t.name}</b>
                  <span className="paper" aria-hidden="true">
                    <span>
                      {t.sections.map((s, i) => (
                        <span key={i}>
                          <b>{s.heading}</b>
                          {s.ask}
                        </span>
                      ))}
                    </span>
                  </span>
                </button>
                <Star on={favorites.includes(t.id)} onChange={(x) => favor(t.id, x)} />
              </li>
            ))}
          </ul>
        ) : (
          <Empty
            art={q ? "search" : "template"}
            title={
              q
                ? T("No results found", "一致するテンプレートがありません")
                : T("No templates here yet", "テンプレートはまだありません")
            }
            action={
              !q && shelf !== "favorites" ? (
                <button type="button" className="button" onClick={() => edit()}>
                  {T("Create template", "テンプレートを作成")}
                </button>
              ) : undefined
            }
          >
            {!q &&
              (shelf === "favorites"
                ? T("Star a template to add it.", "テンプレートにスターを付けると追加されます。")
                : T(
                    "Create one, or open a default template and duplicate it.",
                    "新しく作成するか、標準テンプレートを開いて複製してください。",
                  ))}
          </Empty>
        )}
      </div>
    </div>
  );
}

function TemplateView({
  t,
  mine,
  onCopy,
  onEdit,
  onDelete,
}: {
  t: Shown;
  mine: boolean;
  onCopy: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { show } = useApp();
  return (
    <Dialog
      title={t.name}
      wide
      onClose={() => show(null)}
      actions={
        <>
          {mine && (
            <button type="button" className="button plain danger" onClick={onDelete}>
              {T("Delete", "削除")}
            </button>
          )}
          <span className="grow" />
          <button type="button" className="button" onClick={onCopy}>
            <Icon n="copy" />
            {T("Duplicate and edit", "複製して編集")}
          </button>
          {mine && (
            <button type="button" className="button primary" onClick={onEdit}>
              <Icon n="edit" />
              {T("Edit", "編集")}
            </button>
          )}
        </>
      }
    >
      <dl className="template-view">
        {t.sections.map((s, i) => (
          <div key={i}>
            <dt>{s.heading}</dt>
            <dd>{s.ask || T("The AI decides from the heading.", "見出しをもとにAIが判断します。")}</dd>
          </div>
        ))}
      </dl>
      <p className="hint">
        {T(
          "Choose it on a record, next to “Mind map”.",
          "記録の画面で「マインドマップ」の横から選択できます。",
        )}
      </p>
    </Dialog>
  );
}

let nextRow = 0;
function TemplateEditor({
  from,
  mayHide,
  onSave,
}: {
  from?: Shown;
  mayHide: boolean;
  onSave: (t: { name: string; sections: TemplateSection[]; shared: boolean }) => void;
}) {
  const { show } = useApp(),
    [name, setName] = useState(from?.name ?? ""),
    [shared, setShared] = useState(from?.custom?.shared ?? !mayHide),
    [rows, setRows] = useState(() =>
      (from?.sections ?? [{ heading: "", ask: "" }]).map((s) => ({ ...s, key: nextRow++ })),
    );
  const set = (key: number, x: Partial<TemplateSection>) =>
      setRows((r) => r.map((q) => (q.key === key ? { ...q, ...x } : q))),
    move = (i: number, by: number) =>
      setRows((r) => {
        const n = [...r];
        [n[i], n[i + by]] = [n[i + by]!, n[i]!];
        return n;
      });
  const sections = rows.filter((r) => r.heading.trim()).map(({ heading, ask }) => ({ heading, ask })),
    ok = Boolean(name.trim()) && sections.length > 0;
  return (
    <Dialog
      title={
        from?.custom ? T("Edit template", "テンプレートを編集") : T("Create template", "テンプレートを作成")
      }
      wide
      onClose={() => show(null)}
      onSubmit={() => {
        if (ok) {
          show(null);
          onSave({ name: name.trim(), sections, shared });
        }
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!ok}>
            {T("Save", "保存")}
          </button>
        </>
      }
    >
      <div className="pair">
        <label className="field">
          <span>{T("Template name", "テンプレート名")}</span>
          <input
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder={T("For example: Monthly client review", "例：月次の顧客レビュー")}
          />
        </label>
        <label className="field" title={mayHide ? undefined : needsAccounts()}>
          <span>{T("Who can use it", "使用できるユーザー")}</span>
          <Select
            value={shared ? "all" : "me"}
            disabled={!mayHide}
            options={[
              ["me", T("Only me", "自分のみ")],
              ["all", T("Everyone in the workspace", "ワークスペースの全員")],
            ]}
            onChange={(v) => setShared(v === "all")}
          />
        </label>
      </div>
      <fieldset className="template-rows">
        <legend>{T("Sections, in order", "セクション（この順に表示）")}</legend>
        {rows.map((r, i): ReactNode => (
          <div key={r.key}>
            <input
              value={r.heading}
              maxLength={120}
              aria-label={T(`Heading ${i + 1}`, `見出し ${i + 1}`)}
              placeholder={T("Heading", "見出し")}
              onChange={(e) => set(r.key, { heading: e.target.value })}
            />
            <span>
              <IconButton
                icon="up"
                size={14}
                label={T("Move up", "上へ移動")}
                disabled={!i}
                onClick={() => move(i, -1)}
              />
              <IconButton
                icon="down"
                size={14}
                label={T("Move down", "下へ移動")}
                disabled={i === rows.length - 1}
                onClick={() => move(i, 1)}
              />
              <IconButton
                icon="x"
                size={14}
                label={T("Remove section", "セクションを削除")}
                disabled={rows.length === 1}
                onClick={() => setRows((q) => q.filter((x) => x.key !== r.key))}
              />
            </span>
            <textarea
              rows={2}
              value={r.ask}
              maxLength={1000}
              aria-label={T(`What to write in section ${i + 1}`, `セクション ${i + 1} の内容`)}
              placeholder={T(
                "What should the AI write here? For example: risks raised, with who raised them",
                "AIに書いてほしい内容。例：挙がったリスクと、挙げた人",
              )}
              onChange={(e) => set(r.key, { ask: e.target.value })}
            />
          </div>
        ))}
        <button
          type="button"
          className="button"
          disabled={rows.length >= MAX_SECTIONS}
          onClick={() => setRows((r) => [...r, { heading: "", ask: "", key: nextRow++ }])}
        >
          <Icon n="plus" size={14} />
          {T("Add section", "セクションを追加")}
        </button>
      </fieldset>
    </Dialog>
  );
}
