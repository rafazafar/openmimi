import { type Written, WRITTEN } from "../../shared/languages";
import type { Rule } from "../../shared/rules";
import { spokenName, T } from "../prefs";
import { useApp } from "../store";
import { useTemplates } from "../useTemplates";
import { span } from "./rules";

/** 英語 rather than English, inside a Japanese sentence. */
const inJapanese = (l: Written) => new Intl.DisplayNames("ja", { type: "language" }).of(l) ?? WRITTEN[l][1];

/** What a rule does, in one or two sentences. */
export function useDescribe() {
  const { folders } = useApp(),
    { name } = useTemplates();
  const place = (id: string) => folders?.find((f) => f.id === id)?.name,
    lost = (r: Rule) => {
      const id = r.body.kind === "flow" && r.body.inside ? r.body.inside : r.body.folder;
      return Boolean(folders && id && !place(id));
    };
  const say = ({ body: b }: Rule): string => {
    if (b.kind === "sweep")
      return b.what === "trash"
        ? T(
            `Deletes records for good after ${span(b.days)} in the trash.`,
            `ゴミ箱に入れてから${span(b.days)}経った記録を完全に削除します。`,
          )
        : b.folder
          ? T(
              `Moves records in “${place(b.folder) ?? "?"}” to the trash after ${span(b.days)}.`,
              `「${place(b.folder) ?? "?"}」内の記録を${span(b.days)}後にゴミ箱に移動します。`,
            )
          : T(
              `Moves records to the trash after ${span(b.days)}.`,
              `記録を${span(b.days)}後にゴミ箱に移動します。`,
            );
    const quoted =
      b.words
        .slice(0, 3)
        .map((w) => T(`“${w}”`, `「${w}」`))
        .join(T(" or ", "または")) + (b.words.length > 3 ? "…" : "");
    const when = [
      b.words.length > 0 && T(`mentions ${quoted}`, `${quoted}を含む`),
      b.media !== "any" && (b.media === "video" ? T("is a video", "動画") : T("is audio", "音声")),
      b.spoken && T(`is in ${spokenName(b.spoken)}`, `言語が${spokenName(b.spoken)}`),
    ].filter(Boolean);
    const template = b.template && (name(b.template) ?? T("a deleted template", "削除済みのテンプレート"));
    const minutes =
      b.minutes &&
      [
        T("generate minutes", "議事録を生成"),
        template && T(`with the template ${template}`, `（テンプレート「${template}」）`),
        b.minutesLanguage && T(`in ${WRITTEN[b.minutesLanguage][0]}`, `（${inJapanese(b.minutesLanguage)}）`),
      ]
        .filter(Boolean)
        .join(T(" ", ""));
    const then = [
      minutes,
      b.folder && T(`move to “${place(b.folder) ?? "?"}”`, `「${place(b.folder) ?? "?"}」に移動`),
      b.translate && T(`translate to ${WRITTEN[b.translate][0]}`, `${inJapanese(b.translate)}に翻訳`),
      b.webhook &&
        T(`send recap to ${new URL(b.webhook).hostname}`, `${new URL(b.webhook).hostname} の Webhook に送信`),
    ].filter(Boolean);
    const into = b.inside && (place(b.inside) ?? "?"),
      start = into
        ? T(`When a record arrives in “${into}”`, `「${into}」に記録が追加されたとき`)
        : T("When transcription is completed", "文字起こしが完了したとき");
    return T(
      `${start}${when.length ? ` and it ${when.join(" and ")}` : ""}: ${then.join(", ")}.`,
      `${start}${when.length ? `（${when.join("、")}）` : ""}：${then.join("、")}`,
    );
  };
  return { say, lost };
}
