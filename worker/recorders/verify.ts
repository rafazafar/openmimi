import { bytesToHex } from "@noble/hashes/utils.js";
import type { Fields } from "../../shared/recorders/ports";
import { DOWAY_LIMIT } from "../../shared/recorders/providers/doway/manifest";
import { ownerOf, type User } from "../auth";
import { audioKey } from "../db";
import { bad } from "../http";
import { digest } from "./store";

// The filename and size in the library are only a hint. Before the browser
// removes an original, check the committed import and the actual audio in R2.
export async function verifyDowayImport(env: Env, user: User, id: string, input: Fields) {
  const { filename, size, sha256 } = input;
  if (
    typeof filename !== "string" ||
    !/^20\d{12}\.mp3$/.test(filename) ||
    typeof size !== "number" ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > DOWAY_LIMIT ||
    typeof sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(sha256)
  )
    throw bad("Invalid recording.");
  const saved = env.DB.prepare(
    `SELECT 1 FROM recorder_items r JOIN meetings m ON m.id=r.meeting_id
     WHERE r.user_id=? AND r.provider='doway' AND r.kind='files' AND r.state='committed'
       AND r.external_id=? AND m.id=? AND m.owner_id IS ? AND m.deleted_at IS NULL
       AND m.status IN ('transcribing','summarizing','ready') AND m.upload_id IS NULL
       AND m.content_type='audio/mpeg' AND m.filename=? AND m.size=?`,
  ).bind(user.id, await digest(sha256), id, ownerOf(user), filename, size);
  if (!(await saved.first())) return false;
  const key = audioKey(id);
  const audio = await env.FILES.get(key);
  if (!audio) return false;
  if (audio.size !== size) {
    await audio.body.cancel();
    return false;
  }
  const { DigestStream: Stream } = crypto as Crypto & { DigestStream: typeof DigestStream };
  const hash = new Stream("SHA-256");
  const [bytes] = await Promise.all([hash.digest, audio.body.pipeTo(hash)]);
  if (Number(hash.bytesWritten) !== size || bytesToHex(new Uint8Array(bytes)) !== sha256) return false;
  // A meeting can move to Trash or lose its original while we read the stream.
  const current = await env.FILES.head(key);
  if (!current || current.version !== audio.version || current.size !== size) return false;
  return !!(await saved.first());
}
