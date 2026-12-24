import { check } from "../normalize";
import type { GattTransport, OpusDecoderPort } from "../ports";

const uuid = (n: number) => "19b1000" + n + "-e8f2-537e-4f6c-d104768a1214";
export const OMI = { service: uuid(0), audio: uuid(1), codec: uuid(2) };
function supported(codec: number | undefined, decoder?: OpusDecoderPort): asserts codec is number {
  check(
    codec === 0 || codec === 1 || ((codec === 20 || codec === 21) && decoder),
    "Unknown codec or missing Opus decoder.",
  );
}
export async function decodeOmi(codec: number, packet: Uint8Array, decoder?: OpusDecoderPort) {
  supported(codec, decoder);
  check(packet.length > 3 && packet.length <= 515, "Invalid Omi packet.");
  const data = packet.slice(3);
  if (codec === 0) {
    check(data.length % 2 === 0, "Unaligned PCM.");
    return data;
  }
  const samples = codec === 20 ? 160 : 320;
  // PCM8 is treated as signed two's complement.
  const words = codec === 1 ? Int16Array.from(data, (v) => v << 8) : await decoder!.decode(data, samples);
  check(codec === 1 || words.length === samples, "Wrong Opus duration.");
  const result = new Uint8Array(words.length * 2),
    view = new DataView(result.buffer);
  words.forEach((v, i) => view.setInt16(i * 2, v, true));
  return result;
}
export async function* omiCapture(gatt: GattTransport, decoder?: OpusDecoderPort, signal?: AbortSignal) {
  try {
    const codec = (await gatt.read(OMI.service, OMI.codec))[0];
    supported(codec, decoder);
    const input = await gatt.subscribe(OMI.service, OMI.audio, signal);
    try {
      for await (const packet of input) {
        signal?.throwIfAborted();
        yield await decodeOmi(codec, packet, decoder);
      }
    } finally {
      await gatt.unsubscribe(OMI.service, OMI.audio);
    }
  } finally {
    decoder?.reset();
    decoder?.close();
  }
}
