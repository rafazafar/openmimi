import type { Language } from "../shared/meetings";
import type { UserSettings } from "../shared/accounts";
import { EVERYONE } from "./auth";

export function mainLanguage(mode: Language, code: string | undefined, text: string) {
  if (mode === "ja" || mode === "en") return mode;
  // The mixed recording mode can supply Japanese as a hint even for English speech.
  const detected = mode === "auto" ? code?.toLowerCase().split(/[-_]/)[0] : undefined;
  if (detected === "ja" || detected === "jpn") return "ja";
  if (detected === "en" || detected === "eng") return "en";
  if (detected && !["multi", "und", "auto"].includes(detected)) return null;

  // Some providers omit language codes. Compare Japanese characters with English words.
  const kana = text.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const words = text.match(/[a-z]+/gi)?.length ?? 0;
  if (kana && kana + han >= words * 2) return "ja";
  if (mode === "ja+en" && !kana && han && !words) return "ja";
  if (
    words * 2 > kana + han &&
    (mode === "ja+en" || /\b(the|this|we|you|our|is|are|will|have|and|hello|thanks|please)\b/i.test(text))
  )
    return "en";
  return null;
}

export async function languagePlan(db: D1Database, id: string, run: string, code?: string) {
  const row = await db
    .prepare(
      `SELECT m.language, m.owner_id AS owner, u.settings
    FROM meetings m JOIN users u ON u.id = COALESCE(m.owner_id, ?)
    WHERE m.id = ? AND m.run_id = ? AND m.status = 'summarizing'`,
    )
    .bind(EVERYONE, id, run)
    .first<{ language: Language; owner: string | null; settings: string }>();
  if (!row) return null;
  const { autoTranslate, bilingualMinutes } = JSON.parse(row.settings) as UserSettings;
  if (!autoTranslate && !bilingualMinutes) return null;
  const sample =
    row.language === "auto" || row.language === "ja+en"
      ? await db
          .prepare(
            "SELECT group_concat(substr(text, 1, 500), ' ') AS sample FROM (SELECT text FROM segments WHERE meeting_id = ? ORDER BY idx LIMIT 200)",
          )
          .bind(id)
          .first<string>("sample")
      : "";
  const source = mainLanguage(row.language, code, sample ?? "");
  if (!source) return null;
  const target = source === "en" ? "ja" : "en";
  return { owner: row.owner, source, target, translate: !!autoTranslate, pair: !!bilingualMinutes };
}
