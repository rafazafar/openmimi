import { check } from "../normalize";

// RFC 6716 section 3.2. Packet durations use the Ogg granule clock, even for 16 kHz input.
export function opusSamples(packet: Uint8Array) {
  const toc = packet[0];
  check(toc !== undefined && !(toc & 4), "Expected mono Opus.");
  const config = toc >> 3,
    code = toc & 3,
    flags = packet[1] ?? 0;
  const count = code === 3 ? flags & 63 : code ? 2 : 1;
  const frame =
    config >= 16
      ? 120 << (config & 3)
      : config >= 12
        ? 480 << (config & 1)
        : [480, 960, 1920, 2880][config & 3]!;
  check(count > 0 && count * frame <= 5760, "Invalid Opus duration.");
  let pos = code === 3 ? 2 : 1,
    end = packet.length;
  if (code === 3 && flags & 64) {
    let pad;
    do {
      pad = packet[pos++];
      check(pad !== undefined);
      end -= pad === 255 ? 254 : pad;
    } while (pad === 255);
  }
  if (code === 2 || (code === 3 && flags & 128)) {
    for (let i = 1; i < count; i++) {
      const length = packet[pos++];
      check(length !== undefined);
      end -= length < 252 ? length : length + 4 * packet[pos++]!;
    }
    check(end >= pos && end - pos <= 1275);
  } else
    check(end >= pos && (end - pos) % count === 0 && (end - pos) / count <= 1275, "Invalid Opus packet.");
  return count * frame;
}

function page(
  packet: Uint8Array,
  seq: number,
  serial: number,
  granule: bigint,
  flags: number,
  continues: boolean,
) {
  const count = Math.floor(packet.length / 255) + Number(!continues);
  const bytes = new Uint8Array(27 + count + packet.length),
    view = new DataView(bytes.buffer);
  bytes.set([79, 103, 103, 83, 0, flags]);
  view.setBigInt64(6, granule, true);
  view.setUint32(14, serial, true);
  view.setUint32(18, seq, true);
  bytes[26] = count;
  bytes.fill(255, 27, 27 + count);
  if (!continues) bytes[26 + count] = packet.length % 255;
  bytes.set(packet, 27 + count);
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 24;
    for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  }
  view.setUint32(22, crc, true);
  return bytes;
}

export async function* oggOpus(
  packets: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  serial = crypto.getRandomValues(new Uint32Array(1))[0]!,
) {
  const encoder = new TextEncoder(),
    head = new Uint8Array(19),
    tags = new Uint8Array(24);
  head.set(encoder.encode("OpusHead"));
  head.set([1, 1, 0, 0, 128, 62], 8);
  tags.set(encoder.encode("OpusTags"));
  tags[8] = 8;
  tags.set(encoder.encode("openmimi"), 12);
  yield page(head, 0, serial, 0n, 2, false);
  yield page(tags, 1, serial, 0n, 0, false);
  let seq = 2,
    granule = 0n,
    previous: Uint8Array | undefined;
  for await (let packet of packets) {
    if (previous) yield previous;
    granule += BigInt(opusSamples(packet));
    let flags = 0;
    while (packet.length >= 65025) {
      yield page(packet.subarray(0, 65025), seq++, serial, -1n, flags, true);
      packet = packet.subarray(65025);
      flags = 1;
    }
    previous = page(packet, seq++, serial, granule, flags, false);
  }
  check(previous, "Empty Opus recording.");
  const count = previous[26]!;
  yield page(previous.subarray(27 + count), seq - 1, serial, granule, previous[5]! | 4, false);
}
