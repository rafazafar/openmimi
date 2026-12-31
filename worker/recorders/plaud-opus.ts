import { check } from "../../shared/recorders/normalize";
import { oggOpus, opusSamples } from "../../shared/recorders/protocols/oggOpus";

// NotePin S sends fixed-size 20 ms mono packets without an Ogg container.
const PACKET_BYTES = 80;

async function* packets(chunks: AsyncIterable<Uint8Array>, duration: number | null) {
  const packet = new Uint8Array(PACKET_BYTES);
  let offset = 0,
    count = 0;
  for await (const chunk of chunks) {
    for (let pos = 0; pos < chunk.length;) {
      const n = Math.min(packet.length - offset, chunk.length - pos);
      packet.set(chunk.subarray(pos, pos + n), offset);
      offset += n;
      pos += n;
      if (offset === packet.length) {
        check(opusSamples(packet) === 960, "Unexpected Plaud Opus packet duration.");
        count++;
        yield packet;
        offset = 0;
      }
    }
  }
  check(!offset, "Truncated Plaud Opus packet.");
  // A larger packet can contain several valid-looking 80-byte blocks.
  if (duration) check(Math.abs(count * 20 - duration * 1000) <= 20, "Unexpected Plaud Opus duration.");
}

export function plaudOpus(body: ReadableStream<Uint8Array>, duration: number | null, expected?: number) {
  const reader = body.getReader();
  async function* chunks() {
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      yield value;
    }
    check(expected === undefined || size === expected, "Incomplete Plaud audio.");
  }

  async function* convert() {
    const input = chunks();
    const prefix = new Uint8Array(4);
    let filled = 0;
    for (;;) {
      const { done, value } = await input.next();
      check(!done, "Missing Plaud audio.");
      const n = Math.min(4 - filled, value.length);
      prefix.set(value.subarray(0, n), filled);
      filled += n;
      if (filled < 4) continue;
      async function* replay(rest: Uint8Array) {
        yield prefix;
        yield rest;
        yield* input;
      }
      const source = replay(value.subarray(n));
      if (new TextDecoder().decode(prefix) === "OggS") yield* source;
      else yield* oggOpus(packets(source, duration));
      return;
    }
  }

  const pages = convert();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await pages.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        await reader.cancel().catch(() => undefined);
        throw error;
      }
    },
    async cancel() {
      await reader.cancel();
      await pages.return();
    },
  });
}
