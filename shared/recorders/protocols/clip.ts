import { check, object } from "../normalize";
import { opusSamples } from "./oggOpus";

const uuid = (n: number) => "6E40000" + n + "-B5A3-F393-E0A9-E50E24DCCA9E";
export const CLIP = {
  service: uuid(1),
  command: uuid(2),
  response: uuid(3),
  file: uuid(4),
  visualization: uuid(5),
};

export async function* clipPackets(chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) {
  const prefix = new Uint8Array(2);
  let packet: Uint8Array | undefined,
    offset = 0,
    count = 0;
  for await (const chunk of chunks) {
    for (let pos = 0; pos < chunk.length;) {
      const dst = packet ?? prefix,
        n = Math.min(dst.length - offset, chunk.length - pos);
      dst.set(chunk.subarray(pos, pos + n), offset);
      pos += n;
      offset += n;
      if (offset < dst.length) continue;
      offset = 0;
      if (packet) {
        opusSamples(packet);
        count++;
        yield packet;
        packet = undefined;
      } else {
        const size = prefix[0]! + 256 * prefix[1]!;
        check(size > 0, "Empty Opus frame.");
        packet = new Uint8Array(size);
      }
    }
  }
  check(count && !offset && !packet, "Empty or truncated Clip recording.");
}

export function clipCommand(command: string, via: "ble" | "usb" = "usb", recordingControl = false) {
  check(
    /^(?:GSTAT|BATT|STORAGE|VERSION|TIME|MODE|LIST)(?:\?)?$/.test(command) ||
      /^LIST(?:=\d{14})?(?:\?\d{1,6}&\d{1,3})?$/.test(command) ||
      (via === "ble" && recordingControl && /^(?:REC=[01]|START|STOP|PAUSE|RESUME)$/.test(command)),
    "Unsupported Clip command.",
  );
  return new TextEncoder().encode("AT+" + command + (via === "usb" ? "\r\n" : ""));
}
/** Only feed response notifications here. File notifications use a separate characteristic. */
export async function* clipResponses(chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "",
    quoted = false,
    escaped = false,
    depth = 0;
  for await (const chunk of chunks)
    for (const c of decoder.decode(chunk, { stream: true })) {
      if (!pending && /\s/.test(c)) continue;
      check((pending || c === "{") && pending.length < 65536, "Invalid Clip response.");
      pending += c;
      if (escaped) escaped = false;
      else if (c === "\\" && quoted) escaped = true;
      else if (c === '"') quoted = !quoted;
      else if (!quoted && c === "{") depth++;
      else if (!quoted && c === "}" && --depth === 0) {
        const r = object(JSON.parse(pending));
        check(r.ok === true, r.ok === false && typeof r.msg === "string" ? r.msg : "Invalid Clip response.");
        yield r.data;
        pending = "";
      }
    }
  check(!decoder.decode() && !pending, "Truncated Clip response.");
}
