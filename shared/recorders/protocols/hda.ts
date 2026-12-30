import { mp3Header } from "./mp3";
import { check } from "../normalize";

/** Strict Layer III frame alignment. Unknown HDA wrappers and marker trailers require local conversion. */
export async function* mp3Frames(chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>, pocket = false) {
  const header = new Uint8Array(4);
  let frame: Uint8Array | undefined,
    offset = 0,
    frames = 0,
    format = "";
  for await (const chunk of chunks) {
    for (let pos = 0; pos < chunk.length;) {
      const target = frame ?? header,
        n = Math.min(chunk.length - pos, target.length - offset);
      target.set(chunk.subarray(pos, pos + n), offset);
      offset += n;
      pos += n;
      if (offset < target.length) continue;
      if (frame) {
        yield frame;
        frames++;
        frame = undefined;
        offset = 0;
        continue;
      }
      const info = mp3Header(header);
      check(info, "Invalid MP3 header.");
      const { sampleRate, mono } = info;
      const current = String(sampleRate) + mono;
      check(
        (!format || format === current) && (!pocket || (sampleRate === 16000 && mono)),
        "Unexpected MP3 format.",
      );
      format = current;
      frame = new Uint8Array(info.size);
      frame.set(header);
    }
  }
  check(frames && !offset, "Truncated or empty MP3.");
}
export function extractHda(name: string, chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) {
  check(/^[\w-]+\.hda$/i.test(name), "Invalid HiDock file.");
  return mp3Frames(chunks);
}
