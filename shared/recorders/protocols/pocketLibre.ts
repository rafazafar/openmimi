import { MAX_SIZE } from "../../uploads";
import { decode } from "../http";
import { check } from "../normalize";
import type { GattTransport, WifiApTransport } from "../ports";
import { mp3Frames } from "./hda";

const uuid = (n: number) => "001120a" + n + "-2233-4455-6677-889912345678";
export const POCKET = { service: uuid(0), audio: uuid(1), command: uuid(3) };
const end = Uint8Array.of(186, 90, 2, 143, 4, 186, 90, 2, 143, 4);
export type PocketOptions = { unofficial: boolean; firmware: string; key: string; wifiFirmware?: string };
const day = /^\d{4}-\d\d-\d\d$/;
type Entry = { date: string; timestamp: string; duration: number };

async function* payload(source: AsyncIterable<Uint8Array>, size: number, wifi: boolean) {
  let received = 0;
  for await (const part of source) {
    const n = Math.min(part.length, Math.max(0, size - received));
    if (n) yield part.subarray(0, n);
    for (let i = n; i < part.length; i++)
      check(wifi && part[i] === end[received + i - size], "Invalid Pocket trailer.");
    received += part.length;
    if (received === size + (wifi ? end.length : 0)) return;
  }
  throw new Error("Incomplete Pocket recording.");
}
// PKT01 1.8.9 includes retransmitted short notifications in the announced byte count.
// Only drop a byte-identical copy immediately after a short packet closing a 4 KiB block.
async function* stripRepeatedTail(parts: AsyncIterable<Uint8Array>) {
  let pos = 0,
    longest = 0,
    tail: Uint8Array | undefined;
  for await (const part of parts) {
    const previous = tail;
    tail = undefined;
    if (previous && previous.length === part.length && part.every((b, i) => b === previous[i])) continue;
    longest = Math.max(longest, part.length);
    pos += part.length;
    if (pos % 4096 === 0 && part.length < longest) tail = part.slice();
    yield part;
  }
}

export const pocketFirmware = (version: string) => /^1\.[78](?:\.\d+)?$/.test(version);

/** One authenticated operation per connection. Wi-Fi requires an explicitly selected AP. */
export async function pocketLibre(gatt: GattTransport, options: PocketOptions, signal?: AbortSignal) {
  check(
    options.unofficial === true && pocketFirmware(options.firmware) && /^[a-zA-Z0-9]{16}$/.test(options.key),
    "Unsupported Pocket session.",
  );
  const { service, command, audio } = POCKET;
  const messages = await gatt.subscribe(service, command, signal),
    iterator = messages[Symbol.asyncIterator]();
  const close = () => gatt.unsubscribe(service, command);
  const send = (value: string) => gatt.write(service, command, new TextEncoder().encode("APP&" + value));
  const queue: string[] = [];
  async function receive() {
    signal?.throwIfAborted();
    if (!queue.length) {
      const msg = await iterator.next();
      check(!msg.done && msg.value.length <= 512, "Pocket disconnected.");
      queue.push(
        ...decode(msg.value)
          .trim()
          .split(/(?=MCU&)/),
      );
    }
    return queue.shift()!;
  }
  try {
    await send("SK&" + options.key);
    check((await receive()) === "MCU&SK&OK", "Pocket authentication failed.");
  } catch (e) {
    await close();
    throw e;
  }
  return {
    close,
    async list(date: string) {
      check(day.test(date));
      await send("LIST&" + date);
      const entries: Entry[] = [];
      while (entries.length <= 20000) {
        const line = await receive();
        if (line === "MCU&LIST&" + entries.length) return entries;
        const item = /^MCU&F&([\d-]+)&(\d{14})&(\d+)$/.exec(line);
        check(item && item[1] === date, "Incomplete Pocket listing.");
        entries.push({ date, timestamp: item[2]!, duration: Number(item[3]) });
      }
      throw new Error("Pocket listing too large.");
    },
    async *download(entry: Entry, wifi?: WifiApTransport) {
      check(
        day.test(entry.date) && /^\d{14}$/.test(entry.timestamp) && (!wifi || options.wifiFirmware === "V9"),
      );
      const ble = await gatt.subscribe(service, audio, signal);
      try {
        if (wifi) {
          await send("WIFIO");
          await wifi.connect("192.168.200.1", 8475, signal);
        }
        await send("U&" + entry.date + "&" + entry.timestamp);
        let reply = await receive();
        while (wifi && /^MCU&WIFI/.test(reply)) reply = await receive();
        const size = Number(/^MCU&U&(\d+)$/.exec(reply)?.[1]);
        check(size > 0 && size <= MAX_SIZE, "Invalid Pocket size.");
        if (wifi) {
          await send("U&WIFI");
          check((await receive()) === "MCU&U&WIFI", "Wi-Fi transfer failed.");
        }
        const parts = payload(wifi ? wifi.read(signal) : ble, size, !!wifi);
        yield* mp3Frames(!wifi && options.firmware === "1.8.9" ? stripRepeatedTail(parts) : parts, true);
      } finally {
        await gatt.unsubscribe(service, audio).finally(async () => {
          if (wifi) await wifi.close().finally(() => send("WIFIC"));
        });
      }
    },
  };
}
