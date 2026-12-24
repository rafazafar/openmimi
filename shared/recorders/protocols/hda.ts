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
      const version = (header[1]! >> 3) & 3,
        index = header[2]! >> 4,
        rate = (header[2]! >> 2) & 3,
        mono = header[3]! >> 6 === 3;
      check(
        header[0] === 255 &&
          (header[1]! & 230) === 226 &&
          version !== 1 &&
          index > 0 &&
          index < 15 &&
          rate < 3,
        "Invalid MP3 header.",
      );
      const sampleRate = [44100, 48000, 32000][rate]! / (version === 3 ? 1 : version === 2 ? 2 : 4);
      const bitrate = (
        version === 3
          ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
          : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
      )[index]!;
      const current = String(sampleRate) + mono;
      check(
        (!format || format === current) && (!pocket || (sampleRate === 16000 && mono)),
        "Unexpected MP3 format.",
      );
      format = current;
      frame = new Uint8Array(
        Math.floor(((version === 3 ? 144000 : 72000) * bitrate) / sampleRate) + ((header[2]! >> 1) & 1),
      );
      frame.set(header);
    }
  }
  check(frames && !offset, "Truncated or empty MP3.");
}
export function extractHda(name: string, chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) {
  check(/^[\w-]+\.hda$/i.test(name), "Invalid HiDock file.");
  return mp3Frames(chunks);
}
