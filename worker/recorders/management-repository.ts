export function testResult(
  db: D1Database,
  status: string,
  error: string | null,
  id: string,
  user: string,
  revision: number,
) {
  return db
    .prepare("UPDATE recorder_connections SET status=?,last_error=? WHERE id=? AND user_id=? AND revision=?")
    .bind(status, error, id, user, revision);
}
