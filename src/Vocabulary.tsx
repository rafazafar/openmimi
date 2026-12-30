import { speechCapabilities } from "../shared/speech";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { isWord, MANY_WORDS, MAX_WORD, MAX_WORDS, parseWords, type VocabularyWord } from "../shared/words";
import { translationApi } from "./api/translation";
import { Confirm } from "./Confirm";
import { saveTable } from "./Library";
import { message, N, T, when } from "./prefs";
import { useApp } from "./store";
import { Checkbox, Dialog, Empty, Icon, IconButton, Menu } from "./ui";

/** Names and terms the speech recognition listens for. */
export function Vocabulary() {
  const { version, show, attempt, say, session } = useApp(),
    [list, setList] = useState<VocabularyWord[] | null>(null),
    [problem, setProblem] = useState(""),
    [find, setFind] = useState(""),
    [picked, setPicked] = useState<ReadonlySet<string>>(new Set()),
    file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let stale = false;
    translationApi.words().then(
      (w) => {
        if (!stale) {
          setList(w);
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
  const q = find.trim().toLowerCase(),
    shown = list?.filter((w) => w.word.toLowerCase().includes(q)) ?? [],
    chosen = shown.filter((w) => picked.has(w.id));
  const add = async (words: string[]) => {
    const good = words.filter(isWord),
      skipped = words.length - good.length;
    if (!good.length)
      return say(T("No usable words were found.", "使用できる単語が見つかりませんでした。"), true);
    await attempt(async () => {
      const n = await translationApi.addWords(good);
      say(
        `${T(`Added ${n} ${n === 1 ? "word" : "words"}.`, `${n}語を追加しました。`)}${skipped ? ` ${T(`Skipped ${skipped} that cannot be used.`, `使用できない${skipped}語を除外しました。`)}` : ""}`,
      );
    });
  };
  const upload = async (f: File) =>
    show(<AddDialog value={parseWords(await f.text()).join("\n")} onAdd={(w) => void add(w)} />);
  const download = () => {
    saveTable(
      "vocabulary",
      list!.map((w) => [w.word]),
      true,
    );
  };
  const remove = (words: VocabularyWord[]) =>
    show(
      <Confirm
        title={
          words.length === 1
            ? T(`Delete “${words[0]!.word}”?`, `「${words[0]!.word}」を削除しますか？`)
            : T(`Delete ${words.length} words?`, `${words.length}語を削除しますか？`)
        }
        action={T("Delete", "削除")}
        onYes={() =>
          void attempt(
            () => Promise.all(words.map((w) => translationApi.removeWord(w.id))),
            T("Deleted.", "削除しました。"),
          ).then(() => setPicked(new Set()))
        }
      >
        {T("Transcripts you already have stay as they are.", "作成済みの文字起こしはそのまま残ります。")}
      </Confirm>,
    );
  const pick = (ids: string[], on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      for (const id of ids)
        if (on) n.add(id);
        else n.delete(id);
      return n;
    });
  return (
    <div className="vocabulary">
      <p className="hint">
        {T(
          "Add names, products and special terms so that they are recognized correctly. They apply to new transcripts of the whole workspace.",
          "人名、製品名、専門用語を登録すると、正しく認識されやすくなります。ワークスペース全体の新しい文字起こしに適用されます。",
        )}{" "}
        {speechCapabilities[session.speech].vocabularySurcharge
          ? T(
              "ElevenLabs charges about 20% more per recording while the list has words.",
              "用語が登録されている間、ElevenLabs の文字起こし料金は約20%高くなります。",
            )
          : T(
              "They have no effect yet: this needs an ElevenLabs API key on the server.",
              "現在は適用されません。サーバーに ElevenLabs の API キーが必要です。",
            )}
      </p>
      <div className="library-bar">
        <label className="search">
          <Icon n="search" />
          <input
            type="search"
            placeholder={T("Search", "検索")}
            aria-label={T("Search words", "単語を検索")}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        </label>
        {chosen.length > 0 && (
          <button type="button" className="button danger" onClick={() => remove(chosen)}>
            <Icon n="trash" />
            {T(`Delete ${chosen.length}`, `${chosen.length}件を削除`)}
          </button>
        )}
        <Menu
          label={T("Upload and download", "アップロードとダウンロード")}
          items={[
            {
              label: T("Upload a list (CSV or text)", "リストをアップロード（CSV・テキスト）"),
              icon: "fileUp",
              run: () => file.current?.click(),
            },
            {
              label: T("Download the list", "リストをダウンロード"),
              icon: "download",
              run: list?.length ? download : undefined,
              why: T("The list is empty.", "リストは空です。"),
            },
          ]}
        >
          <button type="button" className="button">
            {T("Upload and download", "アップロードとダウンロード")}
            <Icon n="down" size={14} />
          </button>
        </Menu>
        <button
          type="button"
          className="button primary"
          disabled={(list?.length ?? 0) >= MAX_WORDS}
          onClick={() => show(<AddDialog value="" onAdd={(w) => void add(w)} />)}
        >
          <Icon n="plus" size={14} />
          {T("Add", "追加")}
        </button>
        <input
          ref={file}
          type="file"
          accept=".csv,.txt,text/plain,text/csv"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </div>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {list &&
        (shown.length ? (
          <table>
            <thead>
              <tr>
                <th className="tick">
                  <Checkbox
                    on={chosen.length === shown.length}
                    some={chosen.length > 0 && chosen.length < shown.length}
                    label={T("Select all", "すべて選択")}
                    onChange={(on) =>
                      pick(
                        shown.map((w) => w.id),
                        on,
                      )
                    }
                  />
                </th>
                <th>
                  {T("Word", "単語")}{" "}
                  <small>
                    {list.length}/{MAX_WORDS}
                  </small>
                </th>
                <th className="date">{T("Added", "追加日時")}</th>
                <th className="act">
                  <span className="sr">{T("Actions", "操作")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((w) => (
                <tr key={w.id} className={picked.has(w.id) ? "on" : ""}>
                  <td className="tick">
                    <Checkbox on={picked.has(w.id)} label={w.word} onChange={(on) => pick([w.id], on)} />
                  </td>
                  <td>
                    {w.word}
                    <small className="word-added">{when(w.createdAt)}</small>
                  </td>
                  <td className="date">{when(w.createdAt)}</td>
                  <td className="act">
                    <IconButton
                      icon="edit"
                      size={16}
                      label={T(`Edit ${w.word}`, `「${w.word}」を編集`)}
                      onClick={() =>
                        show(
                          <EditDialog
                            w={w}
                            onSave={(word) =>
                              void attempt(
                                () => translationApi.changeWord(w.id, word),
                                T("Saved.", "保存しました。"),
                              )
                            }
                          />,
                        )
                      }
                    />
                    <IconButton
                      icon="trash"
                      size={16}
                      label={T(`Delete ${w.word}`, `「${w.word}」を削除`)}
                      onClick={() => remove([w])}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty
            art={q ? "search" : "list"}
            title={
              q
                ? T("No results found", "一致する単語がありません")
                : T("No words yet", "単語はまだありません")
            }
          >
            {!q &&
              T(
                "Start with the names that are often misspelled.",
                "間違えられやすい名前から登録してみてください。",
              )}
          </Empty>
        ))}
    </div>
  );
}
function AddDialog({ value, onAdd }: { value: string; onAdd: (words: string[]) => void }) {
  const { show } = useApp(),
    [text, setText] = useState(value),
    words = parseWords(text),
    wrong = words.filter((w) => !isWord(w)),
    good = words.length - wrong.length;
  const note = (x: ReactNode, bad = false) => <p className={bad ? "problem small-text" : "hint"}>{x}</p>;
  return (
    <Dialog
      title={T("Add words", "単語を追加")}
      onClose={() => show(null)}
      onSubmit={() => {
        if (good) {
          show(null);
          onAdd(words);
        }
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary" disabled={!good}>
            {good > 1 ? T(`Add ${good} words`, `${good}語を追加`) : T("Add", "追加")}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{T("One word or name per line", "1行に1つずつ入力")}</span>
        <textarea
          className="word-list"
          autoFocus
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={T("OpenMimi\nSato Kenji\nquarterly review", "OpenMimi\n佐藤健二\n四半期レビュー")}
        />
      </label>
      {wrong.length > 0
        ? note(
            T(
              `Cannot be used: ${wrong.slice(0, 3).join(", ")}${wrong.length > 3 ? "…" : ""}. The limit is ${MAX_WORD} characters and 5 words, without brackets.`,
              `使用できません：${wrong.slice(0, 3).join("、")}${wrong.length > 3 ? "…" : ""}。${MAX_WORD}文字・5単語以内で、括弧は使えません。`,
            ),
            true,
          )
        : words.length > MANY_WORDS
          ? note(
              T(
                `With more than ${MANY_WORDS} words, ElevenLabs bills every recording as at least 20 seconds.`,
                `${MANY_WORDS}語を超えると、ElevenLabs では1件につき最低20秒分が課金されます。`,
              ),
            )
          : note(N(words.length, "word", "words", "語"))}
    </Dialog>
  );
}
function EditDialog({ w, onSave }: { w: VocabularyWord; onSave: (word: string) => void }) {
  const { show } = useApp(),
    [word, setWord] = useState(w.word),
    ok = isWord(word.trim());
  return (
    <Dialog
      title={T("Edit word", "単語を編集")}
      onClose={() => show(null)}
      onSubmit={() => {
        if (ok) {
          show(null);
          onSave(word.trim());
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
      <label className="field">
        <span>{T("Word", "単語")}</span>
        <input value={word} maxLength={MAX_WORD} onChange={(e) => setWord(e.target.value)} />
      </label>
    </Dialog>
  );
}
