import { execFile } from "node:child_process";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { check, field, object, recording } from "../shared/recorders/normalize";
import { plaudAudio } from "../shared/recorders/providers/plaud/adapter";
import type { NormalizedRecording } from "../shared/recorders/types";
import { MAX_SIZE } from "../shared/uploads";
import { childEnv } from "./stdio";

export async function command(action: "audio" | "file", id: string) {
  check(/^[\w][\w.-]{0,255}$/.test(id));
  const { stdout } = await promisify(execFile)("plaud", [action, id], {
    shell: false,
    timeout: 30000,
    maxBuffer: 1048576,
    env: childEnv(),
  });
  return parseCli(action, stdout);
}
export function parseCli(action: "audio" | "file", stdout: string): unknown {
  const text = stdout.trim();
  if (text.startsWith("{")) return JSON.parse(text);
  const lines = text.split(/\r?\n/).map((s) => s.trim());
  if (action === "audio") {
    const urls = lines.filter((line) => /^https:\/\/\S+$/.test(line));
    check(urls.length === 1);
    return urls[0];
  }
  const fields = new Map<string, string>();
  for (const line of lines) {
    const match = /^(id|name|created_at|start_at|audio):\s*(.+)$/.exec(line);
    if (match) {
      check(!fields.has(match[1]!));
      fields.set(match[1]!, match[2]!);
    }
  }
  return {
    id: fields.get("id"),
    name: fields.get("name"),
    audio: fields.get("audio") === "available",
    created_at: fields.get("created_at"),
    start_at: fields.get("start_at") === "-" ? undefined : fields.get("start_at"),
  };
}
export async function pullPlaud(
  id: string,
  host: string,
  upload: (item: NormalizedRecording) => Promise<unknown>,
  run = command,
) {
  const file = object(await run("file", id));
  check(file.id === id && file.audio === true);
  const resolve = (key: string) => run("audio", key);
  async function get() {
    const audio = await plaudAudio(id, resolve);
    check(audio.kind === "url" && new URL(audio.url).hostname === host);
    return fetch(audio.url, { redirect: "error", signal: AbortSignal.timeout(300000) });
  }
  let response = await get();
  if ([401, 403].includes(response.status)) {
    await response.body?.cancel();
    response = await get();
  }
  const type = response.headers.get("content-type")?.split(";")[0];
  check(
    response.status === 200 &&
      response.body &&
      type &&
      ["audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg"].includes(type),
  );
  const length = response.headers.get("content-length");
  if (
    length !== null &&
    (!Number.isSafeInteger(Number(length)) || Number(length) <= 0 || Number(length) > MAX_SIZE)
  ) {
    await response.body.cancel();
    throw new Error("Invalid recording size.");
  }
  const dir = await mkdtemp(join(tmpdir(), "openmimi-")),
    path = join(dir, "audio");
  try {
    let size = 0;
    const reader = response.body.getReader();
    async function* chunks() {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          check((size += value.length) <= MAX_SIZE);
          yield value;
        }
      } finally {
        await reader.cancel();
      }
    }
    await pipeline(chunks(), createWriteStream(path, { flags: "wx", mode: 0o600 }));
    const blob = await openAsBlob(path, { type }),
      ext = type === "audio/mpeg" ? "mp3" : type === "audio/mp4" ? "m4a" : type.slice(6);
    check(size && (length === null || Number(length) === size));
    return await upload(
      recording(
        "plaud",
        "files",
        id,
        field(file.name, 200),
        file.start_at ?? file.created_at,
        { duration: typeof file.duration === "number" ? file.duration / 1000 : undefined },
        { kind: "blob", blob, size, filename: "plaud." + ext, contentType: type },
      ),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
