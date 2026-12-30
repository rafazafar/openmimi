import { expect, test, vi } from "vitest";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { dowayAdapter } from "../../shared/recorders/providers/doway/adapter";
import {
  DOWAY,
  command,
  dowayAudio,
  entry,
  fileRequest,
  freeFraction,
  removeRequest,
  response,
  sizeAt,
} from "../../shared/recorders/protocols/doway";

const allowed = { unofficial: true, experimental: true };
const name = "20260611140302";
const ascii = (s: string) => new TextEncoder().encode(s);

function audio(frames = 80, tail = 28) {
  const bytes = new Uint8Array(144 * frames + tail);
  for (let i = 0; i + 4 <= bytes.length; i += 144) {
    bytes.set([255, 243, 72, 196], i);
    bytes[i + 4] = i / 144;
  }
  return bytes;
}

function file(size: number, id = name) {
  const payload = new Uint8Array(20);
  payload[0] = 1;
  payload.set(ascii(id), 1);
  new DataView(payload.buffer).setUint32(15, size);
  payload[19] = 1;
  return payload;
}

test("X Note uses opposite checksum byte orders for requests and replies", () => {
  expect(bytesToHex(command(1))).toBe("a00a01010091d3");
  expect(bytesToHex(command(5))).toBe("a00a01050051d1");
  const end = hexToBytes("a00a010a0102210e");
  expect(response(end)).toEqual({ code: 10, payload: new Uint8Array([2]) });
  expect(response(command(10, new Uint8Array([2])))).toEqual(response(end));
  for (const i of [0, 1, 2, 4, 5, 6, 7]) {
    const bad = end.slice();
    bad[i] = bad[i]! ^ 1;
    expect(() => response(bad)).toThrow();
  }
  expect(() => response(end.slice(1))).toThrow();
});

test("the file size excludes the trailing flag and the offset uses four big-endian bytes", () => {
  const f = entry(file(0x1020304));
  expect(f).toEqual({
    externalId: name,
    kind: "files",
    size: 0x1020304,
    createdAt: new Date(2026, 5, 11, 14, 3, 2).getTime(),
  });
  const request = fileRequest(f, 0x1020303);
  expect(bytesToHex(request.slice(19, 23))).toBe("01020303");
  expect(request.slice(5, 19)).toEqual(ascii(name));
  for (const index of [-1, 1.2, Infinity, f.size]) expect(() => fileRequest(f, index)).toThrow();
  for (const bad of ["20260230000101", "20250101240000", "../secret/file", "20250301000060"])
    expect(() => entry(file(1, bad))).toThrow();
  expect(() => entry(file(20).slice(0, 19))).toThrow();
});

test("validate MPEG frames, keep an original file tail and trim both edges of a live segment", () => {
  const original = audio(741, 28);
  expect(dowayAudio(original)).toEqual({ data: original, duration: 26.676 });
  const clipped = dowayAudio(original.slice(25), true);
  expect(clipped.data).toEqual(original.slice(144, -28));
  expect(clipped.duration).toBe(26.64);
  expect(() => dowayAudio(original.slice(25))).toThrow();
  for (const damaged of [new Uint8Array(), audio(1, 0), audio(8).slice(1), new Uint8Array(400)]) {
    expect(() => dowayAudio(damaged)).toThrow();
  }
  for (const i of [0, 144, 146, 147, original.length - 28]) {
    const changed = original.slice();
    changed[i] = 0;
    expect(() => dowayAudio(changed)).toThrow();
  }
});

type Scenario = {
  label?: string;
  firmware?: string;
  active?: boolean;
  statusSize?: number;
  size?: number;
  duplicate?: boolean;
  drop?: boolean;
  change?: "serial" | "version" | "size" | "accepted" | "overlap";
  badCrc?: boolean;
  noAudio?: boolean;
  missing?: "eof" | "bytes";
  overflow?: boolean;
  noAck?: boolean;
  wrongSerial?: boolean;
  cleanup?: "ok" | "lost" | "noChange" | "wrongStage" | "otherMissing" | "started" | "replaced";
};
function recorder(s: Scenario = {}) {
  const bytes = audio(),
    offsets: number[] = [],
    codes: number[] = [],
    closed = vi.fn();
  let attempts = 0,
    deletions = 0;
  const open = vi.fn(async () => {
    const connection = ++attempts;
    const sinks = new Map<string, ReadableStreamDefaultController<Uint8Array>>();
    const push = (id: string, b: Uint8Array) => sinks.get(id)!.enqueue(b);
    const reply = (code: Parameters<typeof command>[0], payload: Uint8Array<ArrayBuffer>) => {
      const p = command(code, payload);
      p.subarray(-2).reverse();
      if (s.badCrc) p[5] = p[5]! ^ 1;
      push(DOWAY.reply, p);
    };
    const version = new Uint8Array(16);
    version.set(ascii(connection > 1 && s.change === "version" ? "333333" : (s.firmware ?? "228344")));
    return {
      name: s.label ?? "X Note",
      live: true,
      close() {
        closed();
        for (const c of sinks.values()) c.close();
        sinks.clear();
      },
      async read(): Promise<Uint8Array> {
        throw Error("unexpected read");
      },
      async unsubscribe() {},
      async subscribe(service: string, id: string) {
        expect(service).toBe(DOWAY.service);
        const reader = new ReadableStream<Uint8Array>({
          start(controller) {
            sinks.set(id, controller);
          },
        }).getReader();
        if (id === DOWAY.live) push(id, bytes.slice(15));
        return (async function* () {
          for (;;) {
            const r = await reader.read();
            if (r.done) return;
            yield r.value;
          }
        })();
      },
      async write(service: string, id: string, data: Uint8Array) {
        expect([service, id]).toEqual([DOWAY.service, DOWAY.command]);
        const { code, payload } = response(data);
        codes.push(code);
        switch (code) {
          case 1:
            return reply(
              1,
              s.wrongSerial
                ? new Uint8Array(10)
                : ascii(connection > 1 && s.change === "serial" ? "different!" : "testserial"),
            );
          case 2:
            return reply(2, version);
          case 5: {
            const status = new Uint8Array(s.statusSize ?? 52);
            status[9] = 84;
            status[status.length === 52 ? 10 : 12] =
              s.active || (s.cleanup === "started" && codes.includes(11)) ? 1 : 0;
            if (s.cleanup) status.set([0, 0, 234, 60, 0, 0, 234, 56]);
            return reply(5, status);
          }
          case 3:
            expect([...payload]).toEqual([...version, 0]);
            return reply(3, new Uint8Array([s.noAck ? 1 : 0]));
          case 10: {
            const item = file(
              connection > 1 && s.change === "size" ? bytes.length + 1 : (s.size ?? bytes.length),
            );
            if (s.cleanup && !(deletions === 2 && s.cleanup === "otherMissing"))
              reply(10, file(22222, "20260611140000"));
            if (deletions < 2 || s.cleanup === "noChange")
              reply(10, s.cleanup === "replaced" && codes.includes(11) ? file(bytes.length + 1) : item);
            if (s.duplicate) reply(10, item);
            return reply(10, new Uint8Array([2]));
          }
          case 11: {
            const start = sizeAt(payload, 14);
            expect(payload.slice(0, 14)).toEqual(ascii(name));
            offsets.push(start);
            const accepted = new Uint8Array(5);
            new DataView(accepted.buffer).setUint32(1, bytes.length + Number(s.change === "accepted"));
            reply(11, accepted);
            if (s.noAudio) return;
            const drop = s.drop && offsets.length === 1;
            const packets = bytes.slice(
              start,
              drop ? 6100 : s.missing === "bytes" ? bytes.length - 40 : undefined,
            );
            if (start && s.change === "overlap") packets[10] = packets[10]! ^ 1;
            // Control EOF may arrive before the queued notifications from the other characteristic.
            if (!drop && s.missing !== "eof") reply(11, new Uint8Array([2]));
            if (s.overflow) return push(DOWAY.file, new Uint8Array(bytes.length + 1));
            for (let i = 0; i < packets.length; i += 244) push(DOWAY.file, packets.slice(i, i + 244));
            if (drop) {
              sinks.get(DOWAY.file)!.close();
              sinks.delete(DOWAY.file);
            }
            return;
          }
          case 13: {
            expect(s.cleanup).toBeTruthy();
            expect(payload).toEqual(ascii(name));
            deletions++;
            if (s.cleanup === "lost") throw new DOMException("Lost", "NetworkError");
            const ack =
              s.cleanup === "wrongStage" || deletions === 2 ? "a00a010d0101d0ce" : "a00a010d0100110e";
            return push(DOWAY.reply, hexToBytes(ack));
          }
          default:
            throw Error("unsupported command " + code);
        }
      },
    };
  });
  const controller = new AbortController();
  const progress = vi.fn();
  return {
    device: dowayAdapter(open, { ...allowed, progress }, controller.signal),
    open,
    closed,
    codes,
    offsets,
    controller,
    progress,
    bytes,
  };
}

test("X Note storage uses matching counters and rejects implausible readings", () => {
  const status = new Uint8Array(52);
  expect(freeFraction(status)).toBeUndefined();
  status.set([0, 0, 234, 60, 0, 0, 234, 56]);
  expect(freeFraction(status)).toBe(59960 / 59964);
  expect(freeFraction(status.slice(0, 30))).toBeUndefined();
  status[7] = 61;
  expect(freeFraction(status)).toBeUndefined();
  expect(freeFraction(status.fill(255))).toBeUndefined();
});

test("cleanup requests exactly one named file after verification and confirms the new directory", async () => {
  const m = recorder({ cleanup: "ok" });
  const { items } = await m.device.list();
  const file = items[0]!;
  expect(response(removeRequest(file))).toEqual({ code: 13, payload: ascii(name) });
  for (const externalId of ["", "*", name + "1", name + ".mp3"]) {
    expect(() => removeRequest({ ...file, externalId })).toThrow();
  }
  const verify = vi.fn(async (record: { externalId: string }) => {
    expect(m.codes).not.toContain(13);
    return record.externalId === bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", m.bytes)));
  });
  const result = await m.device.remove(file, verify);
  expect(verify).toHaveBeenCalledOnce();
  expect(result.items.map((f) => f.externalId)).toEqual(["20260611140000"]);
  expect(m.codes.slice(-7)).toEqual([11, 10, 5, 13, 13, 10, 5]);
  await expect(m.device.remove(file, verify)).rejects.toThrow();
  expect(verify).toHaveBeenCalledOnce();
});

test("a changed or unsupported device, failed verification or cancellation never issues a delete", async () => {
  for (const options of [
    { label: "OEM" },
    { firmware: "228345" },
    { statusSize: 30 },
    { active: true },
    { change: "serial" },
    { cleanup: "started" },
    { cleanup: "replaced" },
  ] as const) {
    const m = recorder(options);
    const { items } = await m.device.list();
    await expect(m.device.remove(items[0]!, async () => true)).rejects.toThrow();
    expect(m.codes).not.toContain(13);
  }
  for (const mode of ["cancel", "unverified", "server failure"]) {
    const m = recorder({ cleanup: "ok" });
    const { items } = await m.device.list();
    await expect(
      m.device.remove(items[0]!, async () => {
        if (mode === "cancel") m.controller.abort();
        if (mode === "server failure") throw new Error("offline");
        return mode !== "unverified";
      }),
    ).rejects.toThrow();
    expect(m.codes).not.toContain(13);
  }
});

test("never repeat an uncertain deletion or treat an acknowledgement as proof", async () => {
  for (const cleanup of ["wrongStage", "lost", "noChange", "otherMissing"] as const) {
    const m = recorder({ cleanup });
    const { items } = await m.device.list();
    await expect(m.device.remove(items[0]!, async () => true)).rejects.toMatchObject({ code: "uncertain" });
    await expect(m.device.remove(items[0]!, async () => true)).rejects.toThrow();
    expect(m.codes.filter((c) => c === 13)).toHaveLength(["lost", "wrongStage"].includes(cleanup) ? 1 : 2);
    expect(m.open).toHaveBeenCalledTimes(2);
  }
});

test("require both permissions before I/O and reject unrelated firmware before confirmation", async () => {
  const open = vi.fn();
  for (const flag of ["experimental", "unofficial"]) {
    expect(() => dowayAdapter(open, { ...allowed, [flag]: false }, new AbortController().signal)).toThrow();
  }
  expect(open).not.toHaveBeenCalled();
  for (const s of [{ wrongSerial: true }, { firmware: "beta" }, { badCrc: true }, { statusSize: 29 }]) {
    const mock = recorder(s);
    await expect(mock.device.list()).rejects.toThrow();
    expect(mock.codes).not.toContain(3);
    expect(mock.closed).toHaveBeenCalledOnce();
  }
  for (const s of [{ noAck: true }, { duplicate: true }]) {
    const mock = recorder(s);
    await expect(mock.device.list()).rejects.toThrow();
    expect(mock.offsets).toEqual([]);
  }
});

test("compatible OEM devices can import a file without leaking device identifiers", async () => {
  const m = recorder({ label: "Other OEM", firmware: "123456", statusSize: 30 });
  const { info, items } = await m.device.list();
  expect(info).toMatchObject({ tested: false, firmware: "123456", battery: 84, active: false });
  const recording = await m.device.read(items[0]!);
  expect(recording.audio?.kind).toBe("blob");
  if (recording.audio?.kind !== "blob") throw Error();
  expect(recording.audio.contentType).toBe("audio/mpeg");
  expect(new Uint8Array(await recording.audio.blob.arrayBuffer())).toEqual(m.bytes);
  expect(recording.externalId).toBe(
    bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", m.bytes))),
  );
  expect(JSON.stringify([info, recording])).not.toMatch(/Other OEM|testserial/);
  expect(m.codes).toEqual([1, 2, 5, 3, 10, 1, 2, 5, 3, 10, 11]);
  expect(m.closed).toHaveBeenCalledTimes(2);
});

test("reject unlisted, empty, oversized, growing and replaced recordings", async () => {
  for (const opts of [
    { size: 0 },
    { size: DOWAY.limit + 1 },
    { change: "serial" },
    { change: "version" },
    { change: "size" },
    { change: "accepted" },
    { overflow: true },
    { active: true },
  ] as const) {
    const m = recorder(opts);
    const { items } = await m.device.list();
    await expect(m.device.read({ kind: "files", externalId: "20261224120000" })).rejects.toThrow();
    await expect(m.device.read(items[0]!)).rejects.toThrow();
    expect(m.closed.mock.calls.length).toBe(m.open.mock.calls.length);
  }
});

test("reconnect, verify 4 KiB of overlap and reject a same-size replacement", async () => {
  for (const change of [undefined, "overlap"] as const) {
    const m = recorder({ drop: true, change });
    const { items } = await m.device.list();
    const result = m.device.read(items[0]!);
    if (change) await expect(result).rejects.toMatchObject({ code: "changed" });
    else {
      const saved = await result;
      expect(saved.audio).toMatchObject({ kind: "blob", size: m.bytes.length });
      expect(m.progress).toHaveBeenLastCalledWith(m.bytes.length, m.bytes.length, 1);
    }
    expect(m.offsets).toEqual([0, 6100 - 4096]);
    expect(m.closed).toHaveBeenCalledTimes(3);
  }
});

test("cleanup reads every byte again after a disconnect, before verifying or deleting", async () => {
  const m = recorder({ cleanup: "ok", drop: true });
  const { items } = await m.device.list();
  const verify = vi.fn(async () => true);
  await m.device.remove(items[0]!, verify);
  expect(m.offsets).toEqual([0, 0]);
  expect(verify).toHaveBeenCalledOnce();
  expect(m.codes.filter((n) => n === 13)).toHaveLength(2);
});

test("cancel a stalled transfer, close the port and never retry", async () => {
  const m = recorder({ noAudio: true });
  const { items } = await m.device.list();
  const cancel = new AbortController();
  const pending = m.device.read(items[0]!, {}, cancel.signal);
  await vi.waitFor(() => expect(m.offsets).toHaveLength(1));
  cancel.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(m.closed).toHaveBeenCalledTimes(2);
  await m.device.close();
  await expect(m.device.list()).rejects.toMatchObject({ name: "AbortError" });
  expect(m.open).toHaveBeenCalledTimes(2);
});

test("a live copy needs a tested, active device and never sends a recording control", async () => {
  for (const opts of [
    { active: false },
    { active: true, label: "unverified" },
    { active: true, firmware: "111111" },
  ]) {
    const m = recorder(opts);
    await expect(m.device.captureSegment(new AbortController().signal, vi.fn())).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(m.codes).toEqual([1, 2, 5, 3]);
  }
  const m = recorder({ active: true });
  const stop = new AbortController();
  const record = await m.device.captureSegment(stop.signal, () => stop.abort("save"));
  expect(record.audio).toMatchObject({ kind: "blob", size: 79 * 144 });
  expect(m.codes).toEqual([1, 2, 5, 3]);
  expect(m.closed).toHaveBeenCalledOnce();
});

test("an apparently decodable transfer needs both the exact byte count and EOF", async () => {
  vi.useFakeTimers();
  try {
    for (const missing of ["bytes", "eof"] as const) {
      const m = recorder({ missing });
      const { items } = await m.device.list();
      const failed = expect(m.device.read(items[0]!)).rejects.toMatchObject({ code: "interrupted" });
      await vi.advanceTimersByTimeAsync(60000);
      await failed;
      expect(m.offsets).toHaveLength(4);
      expect(m.closed).toHaveBeenCalledTimes(5);
    }
  } finally {
    vi.useRealTimers();
  }
});

test("cancel and timeout both release an unfinished connection", async () => {
  vi.useFakeTimers();
  try {
    for (const cancel of [true, false]) {
      const ctl = new AbortController();
      const m = recorder(),
        port = await m.open();
      const delayed = Promise.withResolvers<typeof port>();
      const device = dowayAdapter(() => delayed.promise, allowed, ctl.signal);
      const failure = expect(device.list()).rejects.toMatchObject(
        cancel ? { name: "AbortError" } : { code: "interrupted" },
      );
      if (cancel) ctl.abort();
      else await vi.advanceTimersByTimeAsync(16000);
      await failure;
      delayed.resolve(port);
      await vi.advanceTimersByTimeAsync(0);
      expect(m.closed).toHaveBeenCalledOnce();
      expect(m.codes).toEqual([]);
    }
  } finally {
    vi.useRealTimers();
  }
});
