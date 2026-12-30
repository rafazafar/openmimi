/// <reference types="web-bluetooth" />
import { check } from "../../shared/recorders/normalize";
import type { GattTransport } from "../../shared/recorders/ports";

const copy = (v: DataView) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice();

/** Only called from an explicit picker action. Each notification stays a separate packet. */
export async function bluetooth(
  service: string,
  signal: AbortSignal,
): Promise<GattTransport & { close(): void }> {
  signal.throwIfAborted();
  const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [service] }] });
  return connectGatt(device, service, signal);
}

/** Reconnect only to the device the user selected. Never reopen the picker on retry. */
export async function connectGatt(
  device: BluetoothDevice,
  service: string,
  signal: AbortSignal,
): Promise<GattTransport & { close(): void }> {
  signal.throwIfAborted();
  check(device.gatt, "Bluetooth unavailable.");
  let server = device.gatt;
  let closed = false;
  const stops = new Map<string, () => Promise<void>>();
  const close = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    for (const stop of stops.values()) void stop();
    server.disconnect();
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    server = await server.connect();
    signal.throwIfAborted();
  } catch (error) {
    close();
    throw error;
  }
  async function characteristic(id: string, name: string) {
    signal.throwIfAborted();
    check(id === service);
    return (await server.getPrimaryService(id)).getCharacteristic(name);
  }
  return {
    close,
    async read(id, name) {
      return copy(await (await characteristic(id, name)).readValue());
    },
    async write(id, name, bytes) {
      const c = await characteristic(id, name);
      signal.throwIfAborted();
      if (c.properties.write) await c.writeValueWithResponse(bytes.slice());
      else await c.writeValueWithoutResponse(bytes.slice());
    },
    async subscribe(id, name, cancel) {
      check(!stops.has(name));
      const c = await characteristic(id, name);
      signal.throwIfAborted();
      let sink: ReadableStreamDefaultController<Uint8Array>;
      const reader = new ReadableStream<Uint8Array>(
        {
          start(c) {
            sink = c;
          },
        },
        { highWaterMark: 512 },
      ).getReader();
      const fail = () => sink.error(new Error("Bluetooth stream interrupted."));
      const notify = () => {
        if (!c.value || !sink.desiredSize) {
          fail();
          return;
        }
        sink.enqueue(copy(c.value));
      };
      const stop = async () => {
        stops.delete(name);
        device.removeEventListener("gattserverdisconnected", fail);
        c.removeEventListener("characteristicvaluechanged", notify);
        cancel?.removeEventListener("abort", fail);
        await reader.cancel().catch(() => undefined);
        if (!closed && server.connected) await c.stopNotifications().catch(() => undefined);
      };
      stops.set(name, stop);
      device.addEventListener("gattserverdisconnected", fail);
      c.addEventListener("characteristicvaluechanged", notify);
      cancel?.addEventListener("abort", fail, { once: true });
      try {
        await c.startNotifications();
        cancel?.throwIfAborted();
        signal.throwIfAborted();
      } catch (e) {
        await stop();
        throw e;
      }
      return (async function* () {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) return;
          yield chunk.value;
        }
      })();
    },
    async unsubscribe(_, name) {
      await stops.get(name)?.();
    },
  };
}
