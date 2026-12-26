import { useState } from "react";
import type { Command, Entry, Fact, Knowledge } from "../shared/knowledge";
import { knowledgeApi } from "./api/knowledge";
import { ApiError } from "./api/transport";
import { NameAvatar } from "./people";
import { T, message } from "./prefs";
import { ReferenceFields } from "./ReferenceFields";
import { useApp } from "./store";
import { Dialog, Icon, IconButton, Link } from "./ui";

type Category = "person" | "term";
type Editing = { kind: Category; entry?: Entry; rev: number };

function Editor({
  editing,
  close,
  save,
}: {
  editing: Editing;
  close: () => void;
  save: (c: Command) => Promise<void>;
}) {
  const { kind, entry } = editing;
  const person = kind === "person";
  const [fact, setFact] = useState<Fact>({
    kind,
    title: entry?.title ?? "",
    detail: entry?.detail ?? "",
    status: "open",
    owner: "",
    due: "",
    aliases: entry?.aliases,
    pronunciation: entry?.pronunciation,
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const edit = (patch: Partial<Fact>) => setFact((prev) => ({ ...prev, ...patch }));
  const submit = async (command: Command) => {
    if (busy) return;
    setBusy(true);
    try {
      await save(command);
      close();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={
        person
          ? entry
            ? T("Edit person", "関係者を編集")
            : T("Add person", "関係者を追加")
          : entry
            ? T("Edit term", "用語を編集")
            : T("Add term", "用語を追加")
      }
      onClose={close}
      dismissible={!busy}
      onSubmit={() => {
        if (fact.title.trim()) void submit({ op: "save", id: entry?.id, fact });
      }}
      actions={
        <>
          {entry && (
            <button
              type="button"
              disabled={busy}
              className="button plain danger reference-hide"
              onClick={() => void submit({ op: "dismiss", id: entry.id })}
            >
              {T("Hide entry", "項目を非表示")}
            </button>
          )}
          <button type="button" className="button" disabled={busy} onClick={close}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={busy || !fact.title.trim()}>
            {T("Save", "保存")}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{person ? T("Name", "名前") : T("Term", "用語")}</span>
        <input
          required
          maxLength={200}
          value={fact.title}
          disabled={busy}
          onChange={(e) => edit({ title: e.target.value })}
        />
      </label>
      <label className="field">
        <span>{person ? T("Role and affiliation", "役割・所属") : T("Meaning", "意味")}</span>
        <textarea
          rows={2}
          maxLength={1500}
          value={fact.detail}
          disabled={busy}
          onChange={(e) => edit({ detail: e.target.value })}
        />
      </label>
      <ReferenceFields fact={fact} edit={edit} disabled={busy} />
      <p className="hint">
        {person
          ? T(
              "Adding a person does not give them project access.",
              "関係者を追加しても、プロジェクトへのアクセス権は付与されません。",
            )
          : null}{" "}
        {T(
          "Your edits take priority over updates from meetings.",
          "手動で編集した内容は会議からの更新より優先されます。",
        )}
      </p>
      {error && (
        <p role="alert" className="problem">
          {error}
        </p>
      )}
    </Dialog>
  );
}

export function ProjectReferences({
  id,
  editable,
  data,
  setData,
}: {
  id: string;
  editable: boolean;
  data: Knowledge;
  setData: (data: Knowledge) => void;
}) {
  const [editing, setEditing] = useState<Editing>(),
    [query, setQuery] = useState("");
  const { say } = useApp();
  const save = async (c: Command) => {
    if (!editing) return;
    try {
      setData(await knowledgeApi.change(id, c, editing.rev));
      if (c.op === "dismiss")
        say(
          T(
            "Hidden in both tabs. Restore this entry in Knowledge settings.",
            "両方のタブで非表示にしました。ナレッジの設定で元に戻せます。",
          ),
        );
      else say(T("Saved in Project info and Knowledge.", "プロジェクト情報とナレッジに保存しました。"));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setData(await knowledgeApi.get(id));
        throw new Error(
          T(
            "The list changed. Close this window and check the latest entry.",
            "一覧が更新されました。この画面を閉じ、最新の項目を確認してください。",
          ),
        );
      }
      throw e;
    }
  };
  const entries = data.entries.filter(
    (e) => !e.dismissed && (e.kind === "person" || e.kind === "term") && e.status === "open",
  );
  const search = query.trim().toLowerCase();
  return (
    <>
      {(entries.length > 12 || query) && (
        <input
          type="search"
          aria-label={T("Find people or terms", "関係者・用語を検索")}
          placeholder={T("Find people or terms", "関係者・用語を検索")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {(["person", "term"] as const).map((kind) => {
        const person = kind === "person";
        const rows = entries
          .filter(
            (e) =>
              e.kind === kind &&
              [e.title, e.detail, e.pronunciation, ...(e.aliases ?? [])].some((s) =>
                s?.toLowerCase().includes(search),
              ),
          )
          .sort((a, b) => a.title.localeCompare(b.title, T("en", "ja")));
        const title = person ? T("People", "関係者") : T("Terminology", "用語");
        return (
          <section key={kind} className="reference-list" aria-label={title}>
            <div className="reference-head">
              <h2>{title}</h2>
              {editable && (
                <button className="button plain link" onClick={() => setEditing({ kind, rev: data.rev })}>
                  <Icon n="plus" size={15} />
                  {person ? T("Add person", "関係者を追加") : T("Add term", "用語を追加")}
                </button>
              )}
            </div>
            {rows.length ? (
              <ul>
                {rows.map((entry) => (
                  <li key={entry.id}>
                    <div className="reference-name">
                      {person && <NameAvatar name={entry.title} size={30} />}
                      <div>
                        <b>{entry.title}</b>
                        {entry.aliases?.length ? <small>{entry.aliases.join(T(", ", "、"))}</small> : null}
                        {entry.pronunciation && (
                          <small>
                            {T("Pronounced", "読み方")} {entry.pronunciation}
                          </small>
                        )}
                      </div>
                    </div>
                    <div className="reference-definition">
                      {entry.detail}
                      {entry.pending && (
                        <Link to={`/folders/${id}/knowledge#entry=${entry.id}`}>
                          {T("Compare conflicting records", "記録の違いを確認")}
                        </Link>
                      )}
                    </div>
                    {editable && (
                      <IconButton
                        icon="edit"
                        label={T(`Edit ${entry.title}`, `${entry.title}を編集`)}
                        onClick={() => setEditing({ kind, entry, rev: data.rev })}
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">
                {search
                  ? T("No matches.", "該当する項目がありません。")
                  : person
                    ? T(
                        "People and their roles appear here as meetings are processed.",
                        "会議の処理後、関係者と役割がここに表示されます。",
                      )
                    : T(
                        "Project terms and definitions from meetings appear here.",
                        "会議に出た用語と意味がここに表示されます。",
                      )}
              </p>
            )}
          </section>
        );
      })}
      {editing && <Editor editing={editing} close={() => setEditing(undefined)} save={save} />}
    </>
  );
}
