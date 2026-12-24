/// <reference types="w3c-web-usb" />
import { check } from "../../shared/recorders/normalize";
import type { UsbTransport } from "../../shared/recorders/ports";
import { hiDock } from "../../shared/recorders/hardware";
import { jensenFilters, type JensenProfile } from "../../shared/recorders/protocols/jensen";

export async function chooseJensen(profile: JensenProfile, signal: AbortSignal) {
  const filters = jensenFilters(profile);
  check(filters.length, "Unsupported Jensen profile.");
  signal.throwIfAborted();
  const device = await navigator.usb.requestDevice({ filters });
  const close = () => {
    void device.close().catch(() => undefined);
  };
  async function transfer<T>(cancel: AbortSignal, work: () => Promise<T>) {
    cancel.throwIfAborted();
    cancel.addEventListener("abort", close, { once: true });
    try {
      return await work();
    } finally {
      cancel.removeEventListener("abort", close);
    }
  }
  const usb: UsbTransport = {
    vendorId: device.vendorId,
    productId: device.productId,
    async claim(index) {
      await device.open();
      try {
        if (!device.configuration) await device.selectConfiguration(1);
        const endpoints =
          device.configuration?.interfaces.find((i) => i.interfaceNumber === index)?.alternate.endpoints ??
          [];
        const bulk = (n: number, dir: USBDirection) =>
          endpoints.some((e) => e.endpointNumber === n && e.direction === dir && e.type === "bulk");
        check(bulk(1, "out") && bulk(2, "in"), "Unexpected Jensen interface.");
        signal.throwIfAborted();
        await device.claimInterface(index);
      } catch (e) {
        await device.close();
        throw e;
      }
    },
    async transferOut(endpoint, bytes, cancel) {
      const r = await transfer(cancel, () => device.transferOut(endpoint, bytes.slice()));
      check(r.status === "ok" && r.bytesWritten === bytes.length);
    },
    async transferIn(endpoint, cancel) {
      const r = await transfer(cancel, () => device.transferIn(endpoint, 65536));
      check(r.status === "ok" && r.data);
      return new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
    },
    async release(index) {
      try {
        if (device.opened) await device.releaseInterface(index);
      } finally {
        await device.close();
      }
    },
  };
  return hiDock(usb, profile, signal);
}
