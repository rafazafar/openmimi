import type { TranslationState } from "../../shared/words";

const STATE = `SELECT t.language, t.status, t.error, t.created_at AS at,
 (SELECT count(*) FROM segments s WHERE s.meeting_id = t.meeting_id
 AND NOT EXISTS (SELECT 1 FROM translated d WHERE d.meeting_id = s.meeting_id AND d.language = t.language AND d.idx = s.idx)) AS missing
 FROM translations t WHERE t.meeting_id = ?`;
export const getTranslations = async (db: D1Database, id: string) =>
  (await db.prepare(`${STATE} ORDER BY t.language`).bind(id).all<TranslationState>()).results;
export const getTranslation = (db: D1Database, id: string, language: string) =>
  db.prepare(`${STATE} AND t.language = ?`).bind(id, language).first<TranslationState>();
