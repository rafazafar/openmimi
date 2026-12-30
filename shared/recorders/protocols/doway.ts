import { DOWAY_LIMIT } from "../providers/doway/manifest";
import { mp3Header } from "./mp3";

const uuid = (id: string) => "0000" + id + "-0000-1000-8000-00805f9b34fb";
export const DOWAY = {
  service: uuid("b0b0"),
  command: uuid("b0b1"),
  reply: uuid("b0b2"),
  live: uuid("b0b3"),
  file: uuid("b0b4"),
  limit: DOWAY_LIMIT,
};

export class DowayError extends Error {
  constructor(
    readonly code:
      | "unsupported"
      | "changed"
      | "interrupted"
      | "invalid"
      | "active"
      | "unavailable"
      | "unverified"
      | "uncertain"
      | "busy",
  ) {
    super("Doway: " + code);
  }
}

export function requireDoway(condition: unknown, code: DowayError["code"] = "invalid"): asserts condition {
  if (!condition) throw new DowayError(code);
}

export function lostDowayConnection(error: unknown) {
  return (
    (error instanceof DowayError && error.code === "interrupted") ||
    (error instanceof DOMException && error.name === "NetworkError")
  );
}

// FW920 commands use CRC-16/ARC high byte first. X Note replies put the low byte first.
function crc(data: Uint8Array) {
  let value = 0;
  for (const byte of data) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xa001 : 0);
  }
  return value;
}

function packet(code: number, payload: Uint8Array) {
  requireDoway(payload.length <= 255);
  const bytes = new Uint8Array(7 + payload.length);
  bytes.set([0xa0, 10, 1, code, payload.length]);
  bytes.set(payload, 5);
  new DataView(bytes.buffer).setUint16(bytes.length - 2, crc(bytes.subarray(0, -2)));
  return bytes;
}

export function command(code: 1 | 2 | 3 | 5 | 10 | 11, payload = new Uint8Array(0)) {
  return packet(code, payload);
}

// Only an exact filename from a validated directory entry can be addressed.
// There is deliberately no option for a range, an index or an empty name.
export function removeRequest(file: DowayFile) {
  requireDoway(/^20\d{12}$/.test(file.externalId) && file.size > 0 && file.size <= DOWAY.limit);
  return packet(13, new TextEncoder().encode(file.externalId));
}

export function response(bytes: Uint8Array) {
  requireDoway(bytes[0] === 0xa0 && bytes[1] === 10 && bytes[2] === 1 && bytes.length === 7 + bytes[4]!);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.length - 2,
    expected = crc(bytes.subarray(0, n));
  requireDoway(view.getUint16(n, true) === expected || view.getUint16(n) === expected);
  return { code: bytes[3]!, payload: bytes.subarray(5, n) };
}

export type DowayFile = { kind: "files"; externalId: string; createdAt: number; size: number };

export function sizeAt(data: Uint8Array, index: number) {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(index);
}

// X Note reports two counters in the same units. Their ratio does not
// depend on the allocation unit or the size of the filesystem overhead.
export function freeFraction(status: Uint8Array) {
  if (status.length !== 52) return;
  const total = sizeAt(status, 0),
    free = sizeAt(status, 4);
  return total > 0 && total !== 0xffffffff && free <= total ? free / total : undefined;
}

export function entry(data: Uint8Array): DowayFile {
  // The last byte is a flag, not part of the big-endian byte count.
  requireDoway(data.length === 20, "unsupported");
  const externalId = String.fromCharCode(...data.subarray(1, 15));
  requireDoway(/^20\d{12}$/.test(externalId), "unsupported");
  const pair = (i: number) => Number(externalId.slice(i, i + 2));
  const year = Number(externalId.slice(0, 4)),
    month = pair(4) - 1,
    day = pair(6);
  const hour = pair(8),
    min = pair(10),
    sec = pair(12);
  const date = new Date(year, month, day, hour, min, sec);
  requireDoway(
    date.getFullYear() === year &&
      date.getMonth() === month &&
      date.getDate() === day &&
      date.getHours() === hour &&
      date.getMinutes() === min &&
      date.getSeconds() === sec,
  );
  return { kind: "files", externalId, createdAt: date.getTime(), size: sizeAt(data, 15) };
}

export function fileRequest(file: DowayFile, offset: number) {
  requireDoway(
    Number.isInteger(offset) && offset >= 0 && offset < file.size && /^20\d{12}$/.test(file.externalId),
  );
  const payload = new Uint8Array(18);
  payload.set(new TextEncoder().encode(file.externalId));
  new DataView(payload.buffer).setUint32(14, offset);
  return command(11, payload);
}

/** Live notifications can start inside a frame. Stored files must be aligned from byte zero. */
export function dowayAudio(bytes: Uint8Array<ArrayBuffer>, live = false) {
  let start = 0,
    frames = 0,
    samples = 0;
  if (live) {
    // Check three consecutive headers before treating a sync word as the start.
    const limit = Math.min(bytes.length, 2048);
    for (; start < limit; start++) {
      const a = mp3Header(bytes.subarray(start));
      if (!a) continue;
      const b = mp3Header(bytes.subarray(start + a.size));
      if (b && mp3Header(bytes.subarray(start + a.size + b.size))) break;
    }
    requireDoway(start < limit);
  }
  const first = mp3Header(bytes.subarray(start));
  requireDoway(first);
  let offset = start;
  while (offset + 4 <= bytes.length) {
    const next = mp3Header(bytes.subarray(offset));
    requireDoway(next && next.sampleRate === first.sampleRate && next.mono === first.mono);
    if (offset + next.size > bytes.length) break;
    offset += next.size;
    samples += next.samples;
    frames++;
  }
  // Both tested files ended with part of one frame. Preserve original bytes after the
  // device confirms EOF and length. Trim both boundaries for a local live segment.
  requireDoway(frames >= 2);
  if (!live && offset < bytes.length) {
    requireDoway(bytes[offset] === 255);
    if (bytes.length - offset > 1) requireDoway((bytes[offset + 1]! & 0xe6) === 0xe2);
  }
  return { data: live ? bytes.subarray(start, offset) : bytes, duration: samples / first.sampleRate };
}
