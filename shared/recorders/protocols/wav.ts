import { MAX_SIZE } from "../../uploads";
import { check } from "../normalize";

export function wavHeader(size: number) {
  check(Number.isInteger(size) && size > 0 && !(size % 2) && size + 44 <= MAX_SIZE, "Invalid PCM16 size.");
  const header = new Uint8Array(44),
    view = new DataView(header.buffer),
    encoder = new TextEncoder();
  header.set(encoder.encode("RIFF"));
  header.set(encoder.encode("WAVEfmt "), 8);
  header.set(encoder.encode("data"), 36);
  for (const [i, n] of [
    [4, size + 36],
    [16, 16],
    [24, 16000],
    [28, 32000],
    [40, size],
  ] as const)
    view.setUint32(i, n, true);
  for (const [i, n] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ] as const)
    view.setUint16(i, n, true);
  return header;
}
export function wav(pcm: Uint8Array) {
  const bytes = new Uint8Array(pcm.length + 44);
  bytes.set(wavHeader(pcm.length));
  bytes.set(pcm, 44);
  return bytes;
}
