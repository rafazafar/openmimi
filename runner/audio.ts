import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  openSync,
  closeSync,
  readSync,
  writeSync,
  appendFileSync,
  mkdtempSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import type { Job, Piece, Track } from "../shared/runner.ts";

export type Requester = (
  path: string,
  method?: string,
  body?: Buffer | object,
  headers?: Record<string, string>,
) => Promise<Response>;
export type Sink = (pcm: Buffer, id?: string, name?: string) => void;
const rate = 16000,
  bytes = rate * 2;
export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Atomic files contain the upload address and timing. Keep them across process restarts. */
export function spool(root: string, request: Requester, instance: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  let pending: Promise<void> | undefined;
  async function send() {
    for (const file of readdirSync(root).filter((f) => f.endsWith(".pcm"))) {
      const path = join(root, file),
        data = readFileSync(path),
        cut = data.indexOf(10);
      const { url, at, name, instance: original } = JSON.parse(data.subarray(0, cut).toString());
      try {
        await request(url, "PUT", data.subarray(cut + 1), {
          "x-instance": original,
          "x-at": String(at),
          "x-name": encodeURIComponent(name),
        });
      } catch (e) {
        if (String(e).includes("HTTP 403")) {
          // A deleted meeting must not block unrelated recordings.
          renameSync(path, path + ".rejected");
          continue;
        }
        throw e;
      }
      unlinkSync(path);
    }
  }
  function drain() {
    return (pending ??= send().finally(() => {
      pending = undefined;
    }));
  }
  function capture(job: Job) {
    const streams = new Map<string, { name: string; chunks: Buffer[]; size: number; at: number }>();
    let n = 0;
    function flush() {
      for (const [id, { chunks, name, at }] of streams) {
        const path = join(root, job.id + "-" + job.attempt + "-" + n + ".pcm");
        const url = "/jobs/" + job.id + "/" + job.attempt + "/" + id + "/" + n++;
        writeFileSync(
          path + ".tmp",
          Buffer.concat([Buffer.from(JSON.stringify({ url, at, name, instance }) + "\n"), ...chunks]),
          { mode: 0o600 },
        );
        renameSync(path + ".tmp", path);
      }
      streams.clear();
      void drain().catch(() => {});
    }
    const timer = setInterval(flush, 10000);
    const push: Sink = (pcm, id = "mixed", name = "") => {
      const now = Date.now() - Math.round((pcm.length * 1000) / bytes);
      let s = streams.get(id);
      if (s && s.size + pcm.length > bytes * 12) {
        flush();
        s = undefined;
      }
      if (!s) {
        s = { name, chunks: [], size: 0, at: now };
        streams.set(id, s);
      }
      const gap = (now - s.at) * 32 - s.size;
      if (gap > bytes * 2) {
        flush();
        s = { name, chunks: [], size: 0, at: now };
        streams.set(id, s);
      } else if (gap > bytes * 0.08) {
        s.chunks.push(Buffer.alloc(gap));
        s.size += gap;
      }
      s.chunks.push(pcm);
      s.size += pcm.length;
    };
    return {
      push,
      close() {
        clearInterval(timer);
        flush();
      },
    };
  }
  return { capture, drain, empty: () => !readdirSync(root).some((f) => f.endsWith(".pcm")) };
}

export async function encode(source: string, dest: string) {
  await promisify(execFile)("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "s16le",
    "-ar",
    String(rate),
    "-ac",
    "1",
    "-i",
    source,
    "-b:a",
    "48k",
    dest,
  ]);
}
type Source = Piece & { piece: number };
export async function finish(job: Job, request: Requester, root: string, signal: AbortSignal) {
  const url = "/jobs/" + job.id,
    query = "?attempt=" + job.attempt;
  const list = (await (await request(url + "/pieces" + query)).json()) as Source[];
  if (!list.length) return { failure: "nobody-spoke" };
  const dir = mkdtempSync(join(root, "mix-")),
    mix = join(dir, "playback"),
    tracks = new Map<string, Track>(),
    ends = new Map<string, number>();
  const fd = openSync(mix, "w+"),
    zero = list[0]!.at;
  try {
    for (const p of list) {
      signal.throwIfAborted();
      if (!/^(mixed|\d{1,20})$/.test(p.track)) throw Error("Invalid track");
      const data = Buffer.from(
        await (await request(url + "/pieces" + query + "&piece=" + p.piece)).arrayBuffer(),
      );
      // Rejoined calls can overlap with delayed uploads from a replaced instance.
      const at = Math.round(((p.at - zero) * rate) / 1000),
        start = Math.max(at, ends.get(p.track) ?? 0);
      if (start > rate * 86400) throw Error("Invalid time");
      const chunk = data.subarray((start - at) * 2);
      if (!chunk.length) continue;
      ends.set(p.track, start + chunk.length / 2);
      const mixed = Buffer.alloc(chunk.length);
      readSync(fd, mixed, 0, mixed.length, start * 2);
      for (let i = 0; i < chunk.length; i += 2)
        mixed.writeInt16LE(Math.max(-32768, Math.min(32767, mixed.readInt16LE(i) + chunk.readInt16LE(i))), i);
      writeSync(fd, mixed, 0, mixed.length, start * 2);
      const track: Track = tracks.get(p.track) ?? {
        person: p.name ? { id: p.track, name: p.name } : null,
        file: p.track + ".mp3",
        parts: [],
      };
      // Keep voiced frames, preserving every cut in sample time.
      const kept: Buffer[] = [];
      for (let i = 0; i < chunk.length; i += 640) {
        const frame = chunk.subarray(i, i + 640);
        if (
          track.person &&
          !new Int16Array(frame.buffer, frame.byteOffset, frame.length / 2).some((v) => Math.abs(v) > 64)
        )
          continue;
        const time = (start + i / 2) / rate,
          last = track.parts.at(-1);
        if (last && Math.abs(last.at + last.length - time) < 1 / rate) last.length += frame.length / bytes;
        else
          track.parts.push({
            at: time,
            from: last ? last.from + last.length : 0,
            length: frame.length / bytes,
          });
        kept.push(frame);
      }
      if (kept.length) {
        tracks.set(p.track, track);
        appendFileSync(join(dir, p.track), Buffer.concat(kept));
      }
    }
    if (!tracks.size) return { failure: "nobody-spoke" };
    for (const file of ["playback", ...tracks.keys()]) {
      signal.throwIfAborted();
      const source = join(dir, file),
        dest = source + ".mp3";
      if (!statSync(source).size) continue;
      await encode(source, dest);
      await request(url + "/output/" + file + ".mp3" + query, "PUT", readFileSync(dest));
    }
    return { tracks: [...tracks.values()], pieces: list.length };
  } finally {
    closeSync(fd);
    rmSync(dir, { recursive: true, force: true });
  }
}
