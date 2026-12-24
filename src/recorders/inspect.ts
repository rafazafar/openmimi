import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { MAX_SIZE } from "../../shared/uploads";

export type Inspection =
  | { hash: string; peaks?: number[]; duration: number | null; type: "audio/wav" | "audio/mpeg" }
  | { problem: "size" | "format" | "empty" | "removed" };

// Read only headers here. Large data chunks are streamed separately for the file ID.
async function pcm(file: Blob) {
  const header = async (offset: number, length: number) =>
    new DataView(await file.slice(offset, offset + length).arrayBuffer());
  const riff = await header(0, 12);
  if (riff.getUint32(0) !== 0x52494646 || riff.getUint32(8) !== 0x57415645) return;
  let rate = 0,
    frame = 0,
    width = 0;
  for (let pos = 12, chunks = 0; pos + 8 <= file.size && chunks++ < 128;) {
    const view = await header(pos, 24),
      id = view.getUint32(0),
      size = view.getUint32(4, true);
    if (pos + 8 + size > file.size) return;
    if (id === 0x666d7420) {
      if (size < 16 || view.getUint16(8, true) !== 1) return;
      const channels = view.getUint16(10, true),
        bits = view.getUint16(22, true);
      width = bits / 8;
      rate = view.getUint32(12, true);
      frame = view.getUint16(20, true);
      if (!channels || ![8, 16, 24, 32].includes(bits) || frame !== (channels * bits) / 8 || !rate) return;
    }
    if (id === 0x64617461 && frame && size && !(size % frame))
      return { start: pos + 8, size, width, duration: size / frame / rate };
    pos += 8 + size + (size % 2);
  }
  return undefined;
}

async function mp3(file: Blob) {
  const tag = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  const start =
    String.fromCharCode(...tag.slice(0, 3)) === "ID3"
      ? 10 + tag.slice(6).reduce((n, v) => n * 128 + v, 0)
      : 0;
  const data = new Uint8Array(await file.slice(start, start + 8).arrayBuffer());
  const b = data[1]!,
    c = data[2]!;
  return (
    data.length === 8 &&
    file.size > start + 24 &&
    data[0] === 255 &&
    (b & 230) === 226 &&
    (b & 24) !== 8 &&
    c >> 4 > 0 &&
    c >> 4 < 15 &&
    (c & 12) !== 12
  );
}

export async function inspect(file: File): Promise<Inspection> {
  if (!file.size) return { problem: "empty" };
  if (file.size > MAX_SIZE) return { problem: "size" };
  try {
    const wav = /\.wav$/i.test(file.name);
    const data = wav ? await pcm(file) : null;
    if (wav ? !data : !/\.mp3$/i.test(file.name) || !(await mp3(file))) return { problem: "format" };
    const digest = sha256.create();
    const peaks = data ? Array<number>(36).fill(0) : undefined;
    for (let pos = 0; pos < file.size; pos += 1024 ** 2) {
      const bytes = new Uint8Array(await file.slice(pos, pos + 1024 ** 2).arrayBuffer());
      digest.update(bytes);
      // Sample the high byte of little-endian PCM during the same pass.
      if (data && peaks) {
        const stride = data.width * Math.max(1, Math.floor(data.size / data.width / 96000));
        const first = data.start + data.width - 1;
        const offset = first + Math.max(0, Math.ceil((pos - first) / stride)) * stride;
        for (let i = offset; i < Math.min(pos + bytes.length, data.start + data.size); i += stride) {
          const sample = bytes[i - pos]!,
            bin = Math.floor(((i - data.start) * peaks.length) / data.size);
          const level = data.width === 1 ? sample - 128 : sample < 128 ? sample : sample - 256;
          peaks[bin] = Math.max(peaks[bin]!, Math.abs(level));
        }
      }
    }
    return {
      hash: bytesToHex(digest.digest()),
      type: wav ? "audio/wav" : "audio/mpeg",
      duration: data?.duration ?? null,
      peaks,
    };
  } catch (e) {
    return { problem: e instanceof RangeError ? "format" : "removed" };
  }
}
