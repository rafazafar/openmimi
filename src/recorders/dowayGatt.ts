/// <reference types="web-bluetooth" />
import { DOWAY, DowayError, requireDoway } from "../../shared/recorders/protocols/doway";
import { dowayAdapter, type DowayOptions } from "../../shared/recorders/providers/doway/adapter";
import { connectGatt } from "./gatt";

// X Note advertises its name but no service UUID. Other brands may advertise only the service.
export async function chooseDoway(
  options: DowayOptions,
  all: boolean,
  signal: AbortSignal,
  previous?: BluetoothDevice,
) {
  requireDoway(options.unofficial && options.experimental, "unsupported");
  signal.throwIfAborted();
  const pick = (same?: BluetoothDevice) =>
    navigator.bluetooth.requestDevice({
      ...((same ? !same.name : all)
        ? { acceptAllDevices: true as const }
        : {
            filters: [
              { services: [DOWAY.service] },
              ...(same?.name
                ? [{ name: same.name }]
                : ["X Note", "FW920", "DOWAY", "Doway", "Max 7"].map((namePrefix) => ({ namePrefix }))),
            ],
          }),
      optionalServices: [DOWAY.service],
    });
  let device = previous ?? (await pick());
  signal.throwIfAborted();
  const adapter = dowayAdapter(
    async (cancel) => {
      const port = await connectGatt(device, DOWAY.service, cancel);
      try {
        const service = await device.gatt!.getPrimaryService(DOWAY.service);
        const chars = await service.getCharacteristics();
        const properties = (uuid: string) => chars.find((c) => c.uuid === uuid)?.properties;
        requireDoway(
          properties(DOWAY.command)?.writeWithoutResponse &&
            properties(DOWAY.reply)?.notify &&
            properties(DOWAY.file)?.notify,
          "unsupported",
        );
        return { ...port, live: !!properties(DOWAY.live)?.notify, name: device.name };
      } catch (error) {
        port.close();
        if (error instanceof DOMException && error.name === "NotFoundError")
          throw new DowayError("unsupported");
        throw error;
      }
    },
    options,
    signal,
  );
  // Replies have no request ID. A second OpenMimi tab must not interleave
  // a list or a download with the verification and deletion on this link.
  function exclusive<Args extends unknown[], Result>(operation: (...args: Args) => Promise<Result>) {
    return (...args: Args) => {
      if (!navigator.locks) return operation(...args);
      return navigator.locks.request("openmimi-doway-gatt:" + device.id, { ifAvailable: true }, (lock) => {
        requireDoway(lock, "busy");
        return operation(...args);
      });
    };
  }
  return {
    ...adapter,
    list: exclusive(adapter.list),
    read: exclusive(adapter.read),
    remove: exclusive(adapter.remove),
    captureSegment: exclusive(adapter.captureSegment),
    get device() {
      return device;
    },
    // Only a user click after the automatic retries can reopen the picker.
    // Keep the adapter so it also checks the recorder's identity and file size.
    async reselect(cancel: AbortSignal) {
      const next = await pick(device);
      signal.throwIfAborted();
      cancel.throwIfAborted();
      requireDoway(next.id === device.id, "changed");
      device = next;
    },
  };
}
