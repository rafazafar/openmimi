import { decode } from "../http";
import { check } from "../normalize";
import type { UsbTransport } from "../ports";

const owners = new WeakSet<UsbTransport>();
export type JensenProfile = { model: string; firmware: string; experimental: boolean; unofficial: boolean };
type FileEntry = { name: string; size: number; version: number };
export function jensenFilters(p: JensenProfile) {
  if (p.experimental !== true || p.unofficial !== true) return [];
  const products =
    p.model === "H1E" && ["6.2.5", "6.3.0"].includes(p.firmware)
      ? [0xaf0d, 0xb00d, 0x0101, 0x0103]
      : p.model === "P1" && /^(1\.2\.26|1\.4\.\d{1,3})$/.test(p.firmware)
        ? [0xaf0e, 0xb00e, 0x2040]
        : [];
  return [0x10d6, 0x3887].flatMap((vendorId) => products.map((productId) => ({ vendorId, productId })));
}
function request(command: 4 | 5, tag: number, name = "") {
  const bytes = new Uint8Array(12 + name.length),
    view = new DataView(bytes.buffer);
  view.setUint16(0, 0x1234);
  view.setUint16(2, command);
  view.setUint32(4, tag);
  view.setUint32(8, name.length);
  bytes.set(new TextEncoder().encode(name), 12);
  return bytes;
}
const filename = (name: string) => /^[\w-]{1,23}\.hda$/i.test(name);

export async function jensen(usb: UsbTransport, profile: JensenProfile, signal?: AbortSignal) {
  const valid = jensenFilters(profile).some(
    (f) => usb.vendorId === f.vendorId && usb.productId === f.productId,
  );
  check(valid && !owners.has(usb), "Unsupported or busy Jensen device.");
  signal?.throwIfAborted();
  owners.add(usb);
  try {
    await usb.claim(0);
  } catch (e) {
    owners.delete(usb);
    throw e;
  }
  let tag = 0,
    queue = Promise.resolve(),
    closed = false,
    pending = new Uint8Array();
  const controller = new AbortController();
  async function release() {
    if (closed) return;
    closed = true;
    controller.abort();
    try {
      await usb.release(0);
    } finally {
      owners.delete(usb);
    }
  }
  function enqueue<T>(work: (timeout: AbortSignal) => Promise<T>) {
    const result = queue.then(async () => {
      check(!closed, "USB session closed.");
      const timeout = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(120000),
        ...(signal ? [signal] : []),
      ]);
      if (timeout.aborted) {
        await release();
        timeout.throwIfAborted();
      }
      const { promise, reject } = Promise.withResolvers<never>();
      const abort = () => reject(timeout.reason);
      timeout.addEventListener("abort", abort, { once: true });
      try {
        return await Promise.race([work(timeout), promise]);
      } catch (e) {
        await release();
        throw e;
      } finally {
        timeout.removeEventListener("abort", abort);
      }
    });
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  async function take(n: number, timeout: AbortSignal) {
    const data = new Uint8Array(n);
    for (let pos = 0; pos < n;) {
      timeout.throwIfAborted();
      if (!pending.length) pending = (await usb.transferIn(2, timeout)).slice();
      check(pending.length > 0 && pending.length <= 1048576, "Invalid USB transfer.");
      const count = Math.min(n - pos, pending.length);
      data.set(pending.subarray(0, count), pos);
      pending = pending.subarray(count);
      pos += count;
    }
    return data;
  }
  async function response(cmd: number, timeout: AbortSignal, eof = false) {
    const header = new DataView((await take(12, timeout)).buffer),
      length = header.getUint32(8);
    check(
      header.getUint16(0) === 0x1234 &&
        header.getUint16(2) === cmd &&
        header.getUint32(4) === tag &&
        (eof ? length === 0 : length > 0 && length <= 4194304),
      "Invalid Jensen response.",
    );
    return take(length, timeout);
  }
  return {
    async close() {
      controller.abort();
      await queue;
      await release();
    },
    list: () =>
      enqueue(async (timeout) => {
        await usb.transferOut(1, request(4, ++tag), timeout);
        const files: FileEntry[] = [],
          names = new Set<string>();
        let count: number | undefined,
          tail = new Uint8Array();
        while (count === undefined || files.length < count) {
          const body = await response(4, timeout),
            bytes = new Uint8Array(tail.length + body.length);
          bytes.set(tail);
          bytes.set(body, tail.length);
          const view = new DataView(bytes.buffer);
          let pos = 0;
          if (count === undefined) {
            if (bytes.length < 6) {
              tail = bytes;
              continue;
            }
            count = view.getUint32(2);
            check(view.getUint16(0) === 65535 && count <= 20000, "Invalid Jensen listing.");
            pos = 6;
          }
          while (pos + 4 <= bytes.length) {
            const n = view.getUint32(pos) & 0xffffff;
            check(n > 0 && n <= 32);
            if (pos + 30 + n > bytes.length) break;
            const name = decode(bytes.subarray(pos + 4, pos + 4 + n)).replace(/\0+$/, "");
            check(!name.includes("\0") && !names.has(name), "Invalid Jensen filename.");
            names.add(name);
            files.push({ name, size: view.getUint32(pos + 4 + n), version: bytes[pos]! });
            pos += 30 + n;
          }
          tail = bytes.slice(pos);
        }
        check(!tail.length && count === files.length);
        return files.filter((f) => filename(f.name));
      }),
    download: ({ name, size }: FileEntry, write: (chunk: Uint8Array) => Promise<void>) =>
      enqueue(async (timeout) => {
        check(filename(name) && Number.isInteger(size) && size > 0 && size <= 0x7fffffff);
        await usb.transferOut(1, request(5, ++tag, name), timeout);
        let received = 0;
        while (received < size) {
          const data = await response(5, timeout);
          received += data.length;
          check(received <= size, "Jensen size mismatch.");
          await write(data);
          // A full H1E 6.3.0 payload occupies the entire 8192-byte native frame.
          if (
            received === size &&
            data.length === 8180 &&
            profile.model === "H1E" &&
            profile.firmware === "6.3.0"
          ) {
            await response(5, timeout, true);
          }
        }
      }),
  };
}
