import { check, field, JSON_LIMIT, object, transcript } from "../../shared/recorders/normalize";
import { wavHeader } from "../../shared/recorders/protocols/wav";
import { MAX_SIZE } from "../../shared/uploads";
import { bad } from "../http";
import { guard } from "./store";
import type { Source } from "./config";

type Capture = { id: string; session_id: string; bytes: number; chunks: number; created_at: number };
export const staging = (id: string) => "recorder-staging/" + id;
export async function arm(env: Env, s: Source, session: unknown) {
  const id = crypto.randomUUID(),
    g = guard(s);
  const sessionId = field(session),
    now = Date.now();
  const [, r] = await env.DB.batch([
    env.DB.prepare(
      "UPDATE recorder_sessions SET state='expired' WHERE source_id=? AND user_id=? AND state='open' AND created_at<=?",
    ).bind(s.id, s.userId, now - 86400000),
    env.DB.prepare(
      `INSERT INTO recorder_sessions (id,user_id,source_id,session_id,created_at,state) SELECT ?,?,?,?,?,'open' WHERE ${g.sql} ON CONFLICT DO NOTHING`,
    ).bind(id, s.userId, s.id, sessionId, now, ...g.args),
  ]);
  if (!r!.meta.changes) throw bad("Already capturing.", 409);
  return id;
}
export async function append(
  env: Env,
  s: Source,
  kind: "audio" | "transcript",
  session: string | undefined,
  data: Uint8Array<ArrayBuffer>,
  delivery?: string,
) {
  const g = guard(s);
  const active = await env.DB.prepare(
    "SELECT * FROM recorder_sessions WHERE source_id=? AND user_id=? AND state='open' AND created_at>?",
  )
    .bind(s.id, s.userId, Date.now() - 86400000)
    .first<Capture>();
  if (!active || ((kind === "transcript" || session !== undefined) && active.session_id !== session))
    throw bad("No matching capture.", 409);
  const key = staging(active.id + "/" + crypto.randomUUID()),
    size = kind === "audio" ? data.length : 0;
  check(data.length && data.length % (kind === "audio" ? 2 : 1) === 0, "Invalid chunk length.");
  const textSize = data.length - size;
  const receipt = delivery ? kind + "/" + field(delivery) : null;
  await env.FILES.put(key, data);
  const [saved] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO recorder_chunks SELECT id,chunks,?,?,?,? FROM recorder_sessions
      WHERE id=? AND state='open' AND bytes+?<=? AND transcript_bytes+?<=? AND chunks<20000 AND ${g.sql} ON CONFLICT DO NOTHING`,
    ).bind(key, kind, data.length, receipt, active.id, size, MAX_SIZE - 44, textSize, JSON_LIMIT, ...g.args),
    env.DB.prepare(
      `UPDATE recorder_sessions SET chunks=chunks+1, bytes=bytes+?, transcript_bytes=transcript_bytes+? WHERE id=? AND EXISTS
      (SELECT 1 FROM recorder_chunks WHERE capture=? AND seq=recorder_sessions.chunks AND object_key=?)`,
    ).bind(size, textSize, active.id, active.id, key),
  ]);
  if (saved!.meta.changes) return true;
  await env.FILES.delete(key);
  if (
    receipt &&
    (await env.DB.prepare("SELECT 1 FROM recorder_chunks WHERE capture=? AND delivery=?")
      .bind(active.id, receipt)
      .first())
  )
    return false;
  throw bad("Closed or full capture.", 409);
}

export function liveLines(v: unknown) {
  const raw = Array.isArray(v) ? v : (object(v).segments ?? [v]);
  check(Array.isArray(raw) && raw.length > 0 && raw.length <= 20000);
  return raw.map((x) => {
    const row = object(x),
      line = transcript([x])[0]!;
    field(line.text, 20000);
    check(
      typeof line.start === "number" &&
        typeof line.end === "number" &&
        line.start >= 0 &&
        line.end >= line.start &&
        Number.isFinite(line.end),
    );
    if (line.speaker != null) field(line.speaker, 80, "speaker");
    if (line.name != null) field(line.name, 80, "name");
    const id = row.id ?? row.segment_id;
    return { id: id == null ? undefined : field(id), line };
  });
}
export async function assemble(env: Env, s: Source, id: string) {
  const capture = await env.DB.prepare(
    "SELECT * FROM recorder_sessions WHERE id=? AND source_id=? AND user_id=? AND state='sealed'",
  )
    .bind(id, s.id, s.userId)
    .first<Capture>();
  check(capture);
  const chunks = (
    await env.DB.prepare("SELECT object_key,kind,size FROM recorder_chunks WHERE capture=? ORDER BY seq")
      .bind(id)
      .all<{ object_key: string; kind: string; size: number }>()
  ).results;
  check(chunks.length === capture.chunks);
  const lines = new Map<string, unknown>();
  let total = 0;
  for (const c of chunks)
    if (c.kind === "transcript") {
      check((total += c.size) <= JSON_LIMIT);
      const input = await env.FILES.get(c.object_key);
      check(input);
      for (const { id, line } of liveLines(await input.json())) {
        lines.set(id == null ? "n/" + lines.size : "s/" + id, line);
        check(lines.size <= 20000);
      }
    }
  const pcm = chunks.filter((c) => c.kind === "audio"),
    size = capture.bytes,
    audio = size ? { size: size + 44, filename: "live.wav", contentType: "audio/wav" } : undefined;
  let pos = -1;
  const stream = audio
    ? new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (pos === -1) controller.enqueue(wavHeader(size));
          else if (pos === pcm.length) {
            controller.close();
            return;
          } else {
            const object = await env.FILES.get(pcm[pos]!.object_key);
            check(object && object.size === pcm[pos]!.size);
            controller.enqueue(new Uint8Array(await object.arrayBuffer()));
          }
          pos++;
        },
      })
    : undefined;
  return {
    raw: {
      provider: "omi",
      kind: "live",
      externalId: id,
      title: "Omi live",
      createdAt: capture.created_at,
      duration: size / 32000,
      audio,
      segments: [...lines.values()],
    },
    stream,
  };
}

export async function discard(env: Env, id: string) {
  const rows = (
    await env.DB.prepare("SELECT object_key FROM recorder_chunks WHERE capture=?")
      .bind(id)
      .all<{ object_key: string }>()
  ).results;
  for (let i = 0; i < rows.length; i += 1000)
    await env.FILES.delete(rows.slice(i, i + 1000).map((r) => r.object_key));
  await env.DB.prepare("DELETE FROM recorder_sessions WHERE id=?").bind(id).run();
}
