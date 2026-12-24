import { expect, test } from "vitest";
import type { GattTransport, UsbTransport } from "../../shared/recorders/ports";
import { CLIP, clipCommand, clipPackets, clipResponses } from "../../shared/recorders/protocols/clip";
import { extractHda, mp3Frames } from "../../shared/recorders/protocols/hda";
import { jensen } from "../../shared/recorders/protocols/jensen";
import { oggOpus, opusSamples } from "../../shared/recorders/protocols/oggOpus";
import { okf, parseOkf } from "../../shared/recorders/protocols/okf";
import { decodeOmi, OMI, omiCapture } from "../../shared/recorders/protocols/omiGatt";
import { POCKET, pocketLibre } from "../../shared/recorders/protocols/pocketLibre";
import { wav, wavHeader } from "../../shared/recorders/protocols/wav";
import { catalogFrame, mp3, okfFile, opus, usbFrame } from "./fixtures/hardware";

const encoder = new TextEncoder(),
  decoder = new TextDecoder();
async function collect<T>(data: AsyncIterable<T>) {
  const out: T[] = [];
  for await (const item of data) out.push(item);
  return out;
}
async function* split(bytes: Uint8Array) {
  for (const b of bytes) yield Uint8Array.of(b);
}
function radio(codec: number, input: Uint8Array[], messages: string[] = []) {
  const log: string[] = [];
  const gatt: GattTransport = {
    async read(_, id) {
      log.push(id);
      return Uint8Array.of(codec);
    },
    async write(_, _id, bytes) {
      log.push(decoder.decode(bytes));
    },
    async subscribe(_, id) {
      log.push(id);
      return (async function* () {
        yield* id === POCKET.command ? messages.map((m) => encoder.encode(m)) : input;
      })();
    },
    async unsubscribe(_, id) {
      log.push("stop " + id);
    },
  };
  return { gatt, log };
}
test("Omi reads codec before subscribing, drops header and writes a RIFF header matching Python wave", async () => {
  const { gatt, log } = radio(0, [Uint8Array.of(4, 5, 6, 0, 0, 0, 0)]);
  const [pcm] = await collect(omiCapture(gatt));
  expect(log).toEqual([OMI.codec, OMI.audio, "stop " + OMI.audio]);
  expect(Array.from(wav(pcm!), (n) => n.toString(16).padStart(2, "0")).join("")).toBe(
    "524946462800000057415645666d74201000000001000100803e0000007d000002001000646174610400000000000000",
  );
  expect(() => wavHeader(2 ** 32)).toThrow();
  expect(() => wavHeader(3)).toThrow();
  expect(await decodeOmi(1, Uint8Array.of(1, 2, 3, 128, 0, 127))).toEqual(
    Uint8Array.of(0, 128, 0, 0, 0, 127),
  );
  await expect(decodeOmi(0, Uint8Array.of(1, 2, 3, 4))).rejects.toThrow();
  await expect(decodeOmi(1, new Uint8Array(3))).rejects.toThrow();
  await expect(decodeOmi(21, new Uint8Array(4))).rejects.toThrow();
});
test.each([20, 21])("Omi Opus codec %i validates frame duration and tears down on errors", async (codec) => {
  const { gatt, log } = radio(codec, [Uint8Array.of(0, 0, 0, ...opus)]);
  const port = {
    async decode(bytes: Uint8Array, samples: number) {
      expect(bytes).toEqual(opus);
      expect(samples).toBe(codec === 20 ? 160 : 320);
      return new Int16Array(samples);
    },
    reset() {
      log.push("reset");
    },
    close() {
      log.push("close");
    },
  };
  expect((await collect(omiCapture(gatt, port)))[0]?.length).toBe(codec === 20 ? 320 : 640);
  expect(log.slice(-2)).toEqual(["reset", "close"]);
  await expect(
    collect(omiCapture(gatt, { ...port, decode: async () => new Int16Array(1) })),
  ).rejects.toThrow();
  await expect(collect(omiCapture(radio(2, []).gatt, port))).rejects.toThrow();
});
test("split Clip lengths and payloads, EOS, 48 kHz granules, CRC and exact 255 lacing", async () => {
  const data = Uint8Array.of(3, 0, ...opus, 3, 0, ...opus);
  for (let i = 0; i < data.length; i++)
    expect(await collect(clipPackets([data.slice(0, i), data.slice(i)]))).toEqual([opus, opus]);
  const pages = await collect(oggOpus(clipPackets(split(data)), 42));
  expect(pages).toHaveLength(4);
  expect(pages[0]![5]).toBe(2);
  expect(pages[0]!.slice(22, 26)).toEqual(Uint8Array.of(26, 42, 152, 113));
  expect(decoder.decode(pages[1]!.slice(28, 36))).toBe("OpusTags");
  expect(pages[3]![5]).toBe(4);
  expect(new DataView(pages[3]!.buffer).getUint32(6, true)).toBe(1920);
  const full = new Uint8Array(255);
  full[0] = 248;
  expect((await collect(oggOpus([full]))).at(-1)!.slice(26, 29)).toEqual(Uint8Array.of(2, 255, 0));
  expect(opusSamples(Uint8Array.of(249, 0, 0))).toBe(1920);
  for (const chunk of [[], [0, 0], [2], [3, 0, 248], [2, 0, 251, 0], [2, 0, 251, 7], [2, 0, 249, 0]])
    await expect(collect(clipPackets([new Uint8Array(chunk)]))).rejects.toThrow();
});
test("Clip AT commands reject injection and distinguish fragmented responses and errors", async () => {
  expect(CLIP.visualization).toMatch(/^6E400005/);
  expect(decoder.decode(clipCommand("GSTAT"))).toBe("AT+GSTAT\r\n");
  expect(decoder.decode(clipCommand("LIST=20240203100000", "ble"))).toBe("AT+LIST=20240203100000");
  expect(() => clipCommand("LIST\nAT+FORMAT")).toThrow();
  expect(() => clipCommand("REC=1", "usb", true)).toThrow();
  expect(decoder.decode(clipCommand("REC=1", "ble", true))).toBe("AT+REC=1");
  expect(
    await collect(
      clipResponses(split(encoder.encode('{"ok":true,"data":{"name":"声}"}}\r\n{"ok":true,"data":2}'))),
    ),
  ).toEqual([{ name: "声}" }, 2]);
  await expect(collect(clipResponses([encoder.encode('{"ok":false,"msg":"Busy"}')]))).rejects.toThrow("Busy");
  await expect(collect(clipResponses([encoder.encode('{"ok":')]))).rejects.toThrow();
});
test("OKF reads only selected files, with ISO offsets, Unicode, checklists and backlinks", async () => {
  const entry = parseOkf("\uFEFF" + okfFile.replaceAll("\n", "\r\n"));
  expect(entry).toMatchObject({
    externalId: "daily-1",
    createdAt: Date.UTC(2025, 0, 10, 0, 30),
    speakers: { speaker_0: "Alice", speaker_1: "Bob" },
  });
  expect(entry.summary!.sections[0]!.blocks[0]!.text).toBe("See [[Plan]]");
  expect(entry.summary!.sections[2]!.blocks[0]).toMatchObject({ kind: "todo", done: true });
  expect(entry.segments[0]).toMatchObject({ text: "おはよう", start: 1, end: 2 });
  const fs = okf({
    async list() {
      return ["a.md", "a.wav", "../b.md"];
    },
    async open(name) {
      return new Blob([name === "a.md" ? okfFile : wav(new Uint8Array(0x80c2 - 36))]);
    },
  });
  const page = await fs.list!({});
  expect(page.items).toHaveLength(1);
  expect((await fs.read!(page.items[0]!, { audio: true }))!.audio).toMatchObject({
    kind: "blob",
    size: 0x80c2 + 8,
  });
  await expect(fs.read!({ kind: "sessions", externalId: "../b.md" })).rejects.toThrow();
  const wrong = okf({
    async list() {
      return ["a.md", "other.wav"];
    },
    async open() {
      return new Blob([okfFile]);
    },
  });
  await expect(wrong.read!({ kind: "sessions", externalId: "a.md" }, { audio: true })).rejects.toThrow(
    "matching",
  );
  for (const yaml of ["title: double", "bad: !file /tmp", "v: &id [1]\na: *id"])
    expect(() => parseOkf(okfFile.replace("title:", yaml + "\ntitle:"))).toThrow();
});
const options = { key: "a".repeat(16), firmware: "1.8", unofficial: true, wifiFirmware: "V9" };
const date = "2026-03-28",
  timestamp = "20260328001919";
test.each([false, true])("Pocket BLE and AP transfer identical frames, AP = %s", async (wifi) => {
  const { gatt, log } = radio(
    0,
    [mp3.slice(0, 2), mp3.slice(2)],
    ["MCU&SK&OK", "MCU&F&" + date + "&" + timestamp + "&1MCU&LIST&1", "MCU&U&144", "MCU&U&WIFI"],
  );
  const client = await pocketLibre(gatt, options);
  const [file] = await client.list(date);
  expect(file).toMatchObject({ date, timestamp });
  const ap = {
    async connect() {
      log.push("connected");
    },
    read: () => split(Uint8Array.of(...mp3, 186, 90, 2, 143, 4, 186, 90, 2, 143, 4)),
    async close() {
      log.push("closed");
    },
  };
  expect(await collect(client.download(file!, wifi ? ap : undefined))).toEqual([mp3]);
  await client.close();
  expect(log[1]).toBe("APP&SK&" + options.key);
  expect(log.includes("APP&U&WIFI")).toBe(wifi);
  expect(log.includes("closed")).toBe(wifi);
});
test("Pocket gates before device I/O, refuses an invalid session and rejects corrupt MP3", async () => {
  const { gatt, log } = radio(0, [], ["MCU&SK&ERR"]);
  for (const extra of [{ key: "short" }, { unofficial: false }, { firmware: "1.9" }])
    await expect(pocketLibre(gatt, { ...options, ...extra })).rejects.toThrow();
  expect(log).toEqual([]);
  await expect(pocketLibre(gatt, options)).rejects.toThrow(/authentication/);
  await expect(collect(mp3Frames([mp3.slice(1)]))).rejects.toThrow();
  await expect(collect(extractHda("abc.hda", [mp3.slice(0, -1)]))).rejects.toThrow();
  expect(await collect(extractHda("abc.hda", split(mp3)))).toEqual([mp3]);
});
const profile = { model: "H1E", firmware: "6.3.0", experimental: true, unofficial: true };
function device(
  productId = 0xb00d,
  input = [catalogFrame.slice(0, 7), catalogFrame.slice(7), usbFrame(5, 2, mp3)],
) {
  const log: number[] = [];
  const usb: UsbTransport = {
    vendorId: 0x10d6,
    productId,
    async claim() {
      log.push(0);
    },
    async release() {
      log.push(-1);
    },
    async transferIn() {
      return input.shift()!;
    },
    async transferOut(_, bytes) {
      log.push(bytes[3]!);
    },
  };
  return { usb, log };
}
test("Jensen firmware gates run before claim and unsupported commands never reach USB", async () => {
  const { usb, log } = device();
  for (const extra of [
    { experimental: false },
    { unofficial: false },
    { model: "P1" },
    { firmware: "6.3.1" },
  ])
    await expect(jensen(usb, { ...profile, ...extra })).rejects.toThrow();
  expect(log).toEqual([]);
  for (const firmware of ["1.2.26", "1.4.9"])
    await (await jensen(device(0xb00e).usb, { ...profile, model: "P1", firmware })).close();
  await (await jensen(usb, { ...profile, firmware: "6.2.5" })).close();
});
test("Jensen serializes reads and matches the response tag even across split transfers", async () => {
  const { usb, log } = device(),
    client = await jensen(usb, profile);
  await expect(jensen(usb, profile)).rejects.toThrow();
  const files = client.list(),
    chunks: Uint8Array[] = [];
  const download = client.download({ name: "A.hda", version: 5, size: 144 }, async (chunk) => {
    chunks.push(chunk);
  });
  expect(await files).toEqual([{ name: "A.hda", version: 5, size: 144 }]);
  await download;
  await client.close();
  expect(chunks).toEqual([mp3]);
  expect(log).toEqual([0, 4, 5, -1]);
  const bad = device(0xb00d, [usbFrame(4, 8, mp3)]),
    other = await jensen(bad.usb, profile);
  await expect(other.list()).rejects.toThrow();
  expect(bad.log).toEqual([0, 4, -1]);
});

test("Pocket 1.8.9 strips only the duplicated short notification at a block boundary", async () => {
  const bytes = new Uint8Array(144 * 30);
  for (let i = 0; i < bytes.length; i += mp3.length) bytes.set(mp3, i);
  const tail = bytes.slice(3904, 4096);
  const chunks = [
    ...Array.from({ length: 16 }, (_, i) => bytes.slice(i * 244, i * 244 + 244)),
    tail,
    tail,
    bytes.slice(4096),
  ];
  const { gatt } = radio(0, chunks, ["MCU&SK&OK", "MCU&U&" + (bytes.length + tail.length)]);
  const client = await pocketLibre(gatt, { ...options, firmware: "1.8.9" });
  expect(await collect(client.download({ date, timestamp, duration: 1 }))).toEqual(Array(30).fill(mp3));
  await client.close();
});
test("cancelled Jensen reads release the interface and prevent queued writes", async () => {
  const { usb, log } = device();
  const control = new AbortController();
  usb.transferIn = async (_, signal) => {
    control.abort();
    signal.throwIfAborted();
    throw new Error("Expected cancellation.");
  };
  const session = await jensen(usb, profile, control.signal);
  const results = await Promise.allSettled([session.list(), session.list()]);
  expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
  expect(log).toEqual([0, 4, -1]);
});
test("direct adapters limit downloads to listed files and normalize MP3 and WAV blobs", async () => {
  const { captureWav, hiDock, omiGatt, pocketDevice } = await import("../../shared/recorders/hardware");
  const controller = new AbortController();
  const pocket = radio(
    0,
    [mp3],
    ["MCU&SK&OK", "MCU&F&" + date + "&" + timestamp + "&1MCU&LIST&1", "MCU&U&144"],
  );
  for (const deviceAdapter of [
    await hiDock(device().usb, profile),
    await pocketDevice(pocket.gatt, options, controller.signal),
  ]) {
    expect(deviceAdapter.descriptor.state).toBe("available");
    const page = await deviceAdapter.list!({ start: date });
    await expect(deviceAdapter.read!({ kind: "files", externalId: "unknown" })).rejects.toThrow();
    const item = await deviceAdapter.read!(page.items[0]!);
    expect(item?.audio).toMatchObject({ kind: "blob", size: 144, contentType: "audio/mpeg" });
    await deviceAdapter.close?.();
  }
  const gatt = radio(0, []).gatt;
  gatt.subscribe = async () =>
    (async function* () {
      yield Uint8Array.of(0, 0, 0, 0, 0);
      controller.abort("save");
    })();
  const item = await captureWav(omiGatt(gatt), controller.signal);
  expect(item.audio).toMatchObject({ size: 46, contentType: "audio/wav" });
  expect(item.duration).toBe(1 / 16000);
});

test("H1E 6.3.0 consumes the empty EOF after a capacity-aligned payload before the next read", async () => {
  const { usb } = device(0xb00d, [
    usbFrame(5, 1, new Uint8Array(8180)),
    usbFrame(5, 1, new Uint8Array()),
    usbFrame(5, 2, mp3),
  ]);
  const client = await jensen(usb, profile),
    lengths: number[] = [];
  for (const size of [8180, 144])
    await client.download({ name: "A.hda", size, version: 5 }, async (b) => {
      lengths.push(b.length);
    });
  expect(lengths).toEqual([8180, 144]);
  await client.close();
});
