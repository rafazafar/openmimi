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
  const device =
    previous ??
    (await navigator.bluetooth.requestDevice({
      ...(all
        ? { acceptAllDevices: true as const }
        : {
            filters: [
              { services: [DOWAY.service] },
              ...["X Note", "FW920", "DOWAY", "Max 7"].map((namePrefix) => ({ namePrefix })),
            ],
          }),
      optionalServices: [DOWAY.service],
    }));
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
  return { ...adapter, device };
}
