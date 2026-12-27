import type { Entry } from "../shared/knowledge";

export const fold = (text: string) => text.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
export const searchable = (entry: Entry) =>
  fold(
    [
      entry.title,
      entry.detail,
      entry.owner,
      entry.due,
      entry.pronunciation,
      ...(entry.aliases ?? []),
      entry.proposal?.title,
      entry.proposal?.detail,
      entry.pending?.title,
      entry.pending?.detail,
    ].join(" "),
  );

const common = new Set(
  (
    "the and for from with this that will are new before after into about next update updates review plan check send confirm change changes meeting project team " +
    "対応 確認 予定 方針 検討 変更 見直し 作成 実施 必要 内容 調整 追加 依頼 進捗 方法 作業 状況 共有 決定 仕様 開発 利用 今後 今回 次回 時点 課題 整理 会議 場合 設定 機能 一覧 について"
  ).split(" "),
);

export type Topic = { label: string; entries: Entry[] };

// Keep topic membership separate from entry identity. A fact can appear under several subjects.
export function knowledgeTopics(entries: Entry[]): Topic[] {
  const subjects = entries.filter((e) => !["overview", "person", "term"].includes(e.kind));
  if (subjects.length < 2 || !Intl.Segmenter) return [];
  const candidates = new Map<string, { label: string; terms: string[]; glossary: boolean; titles: number }>();
  const aliases = new Map<string, string>();
  for (const e of entries) {
    if (e.kind !== "term" || e.pending || e.status === "proposed") continue;
    const terms = [e.title, ...(e.aliases ?? [])].map(fold).filter(Boolean);
    const key = fold(e.title);
    candidates.set(key, { label: e.title, terms, glossary: true, titles: 0 });
    for (const term of terms) aliases.set(term, key);
  }
  const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
  for (const e of subjects) {
    const seen = new Set<string>();
    for (const { segment, isWordLike } of segmenter.segment(e.title.normalize("NFKC"))) {
      if (!isWordLike) continue;
      const key = aliases.get(fold(segment)) ?? fold(segment);
      if (seen.has(key)) continue;
      seen.add(key);
      const known = candidates.get(key);
      if (known) known.titles++;
      else if (
        !common.has(key) &&
        /[\p{L}]/u.test(key) &&
        !/^[\p{Script=Hiragana}ー]+$/u.test(key) &&
        (key.length >= 3 || /^[\p{Script=Han}A-Z]{2}$/u.test(segment))
      ) {
        candidates.set(key, { label: segment, terms: [key], glossary: false, titles: 1 });
      }
    }
  }
  const documents = subjects.map((e) => ({ e, text: fold(e.title + " " + e.detail) }));
  // Prefer shared vocabulary and recurring names over general words in meeting notes.
  const ranked = [...candidates.values()]
    .filter((c) => c.glossary || c.titles >= 2)
    .map((c) => {
      const terms = c.terms.map(
        (term) =>
          new RegExp(
            (/^[a-z0-9]/.test(term) ? "(?<![a-z0-9])" : "") +
              term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
              (/[a-z0-9]$/.test(term) ? "(?![a-z0-9])" : ""),
            "u",
          ),
      );
      const matches = documents.filter((d) => terms.some((t) => t.test(d.text))).map((d) => d.e);
      const weight = c.glossary ? 4 : /[A-Z\p{Script=Katakana}]/u.test(c.label) ? 2 : 1;
      return { label: c.label, entries: matches, score: weight * (c.titles + Math.sqrt(matches.length)) };
    })
    .filter((c) => c.entries.length >= 2)
    .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, "ja"));
  const topics: Topic[] = [];
  const covered = new Set<Entry>();
  for (const topic of ranked) {
    if (topics.length === 12) break;
    if (!topic.entries.some((e) => !covered.has(e))) continue;
    topics.push(topic);
    for (const e of topic.entries) covered.add(e);
  }
  return topics;
}
