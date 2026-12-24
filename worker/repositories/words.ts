export function words(db: D1Database, limit: number) {
  return db.prepare("SELECT word FROM vocabulary ORDER BY created_at DESC LIMIT ?").bind(limit);
}
export function vocabulary(db: D1Database) {
  return db.prepare("SELECT id, word, created_at AS createdAt FROM vocabulary ORDER BY word COLLATE NOCASE");
}
export function add(db: D1Database, words: string, now: number, limit: number) {
  return db
    .prepare(
      `INSERT INTO vocabulary SELECT value->>0, value->>1, ?2 FROM json_each(?1) WHERE (SELECT count(*) FROM vocabulary) + json_array_length(?1) <= ?3 ON CONFLICT DO NOTHING`,
    )
    .bind(words, now, limit);
}
export function count(db: D1Database) {
  return db.prepare("SELECT count(*) AS n FROM vocabulary");
}
export function duplicate(db: D1Database, word: string, id: string) {
  return db.prepare("SELECT 1 FROM vocabulary WHERE word = ? AND id <> ?").bind(word, id);
}
export function edit(db: D1Database, word: string, id: string) {
  return db.prepare("UPDATE vocabulary SET word = ? WHERE id = ?").bind(word, id);
}
export function remove(db: D1Database, id: string) {
  return db.prepare("DELETE FROM vocabulary WHERE id = ?").bind(id);
}
export function clearLines(db: D1Database, id: string, indices: string) {
  return db
    .prepare("DELETE FROM translated WHERE meeting_id = ? AND idx IN (SELECT value FROM json_each(?))")
    .bind(id, indices);
}
export function clearTranslations(db: D1Database, id: string) {
  return db.prepare("DELETE FROM translations WHERE meeting_id = ?").bind(id);
}
export function translationRun(db: D1Database, id: string, language: string) {
  return db
    .prepare("SELECT run_id AS run FROM translations WHERE meeting_id = ? AND language = ?")
    .bind(id, language);
}
export function markFailed(db: D1Database, id: string, language: string, run: string) {
  return db
    .prepare(
      "UPDATE translations SET status = 'failed', error = 'Translation stopped unexpectedly. Try again.' WHERE meeting_id = ? AND language = ? AND run_id = ?",
    )
    .bind(id, language, run);
}
export function lines(db: D1Database, id: string, language: string) {
  return db
    .prepare("SELECT idx, text FROM translated WHERE meeting_id = ? AND language = ?")
    .bind(id, language);
}
export function hasSegments(db: D1Database, id: string) {
  return db.prepare("SELECT 1 FROM segments WHERE meeting_id = ?").bind(id);
}
export function start(db: D1Database, id: string, language: string, run: string, now: number) {
  return db
    .prepare(
      "INSERT INTO translations VALUES (?, ?, 'working', NULL, ?, ?) ON CONFLICT DO UPDATE SET status = 'working', error = NULL, run_id = excluded.run_id, created_at = excluded.created_at WHERE status <> 'working'",
    )
    .bind(id, language, run, now);
}
export function clearLanguage(db: D1Database, id: string, language: string) {
  return db.prepare("DELETE FROM translated WHERE meeting_id = ? AND language = ?").bind(id, language);
}
export function failStart(db: D1Database, id: string, language: string, run: string) {
  return db
    .prepare(
      "UPDATE translations SET status = 'failed', error = 'Processing could not start. Try again.' WHERE meeting_id = ? AND language = ? AND run_id = ?",
    )
    .bind(id, language, run);
}
export function removeTranslation(db: D1Database, id: string, language: string) {
  return db.prepare("DELETE FROM translations WHERE meeting_id = ? AND language = ?").bind(id, language);
}
export function finish(
  db: D1Database,
  status: string,
  error: string | null,
  id: string,
  language: string,
  run: string,
) {
  return db
    .prepare(
      "UPDATE translations SET status = ?, error = ? WHERE meeting_id = ? AND language = ? AND run_id = ?",
    )
    .bind(status, error, id, language, run);
}
export function remaining(db: D1Database, id: string, language: string) {
  return db
    .prepare(
      "SELECT idx, length(text) AS size FROM segments s WHERE meeting_id = ?1 AND NOT EXISTS (SELECT 1 FROM translated d WHERE d.meeting_id = ?1 AND d.language = ?2 AND d.idx = s.idx) ORDER BY idx",
    )
    .bind(id, language);
}
export function segments(db: D1Database, id: string, indices: string) {
  return db
    .prepare(
      "SELECT idx, text FROM segments WHERE meeting_id = ? AND idx IN (SELECT value FROM json_each(?)) ORDER BY idx",
    )
    .bind(id, indices);
}
export function context(db: D1Database, id: string, index: number) {
  return db
    .prepare("SELECT text FROM segments WHERE meeting_id = ? AND idx < ? ORDER BY idx DESC LIMIT 4")
    .bind(id, index);
}
export function save(
  db: D1Database,
  id: string,
  language: string,
  translatedLines: string,
  lines: string,
  run: string,
) {
  return db
    .prepare(
      "INSERT OR REPLACE INTO translated SELECT ?1, ?2, s.idx, v.value->>'text' FROM json_each(?3) v JOIN json_each(?4) o ON o.value->>'idx' = v.value->>'idx' JOIN segments s ON s.meeting_id = ?1 AND s.idx = v.value->>'idx' AND s.text = o.value->>'text' WHERE trim(v.value->>'text') <> '' AND EXISTS (SELECT 1 FROM translations WHERE meeting_id = ?1 AND language = ?2 AND run_id = ?5)",
    )
    .bind(id, language, translatedLines, lines, run);
}
