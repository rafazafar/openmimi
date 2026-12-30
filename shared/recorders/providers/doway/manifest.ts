import type { Manifest } from "../contract";

export const DOWAY_LIMIT = 256 * 1024 ** 2;

export const manifest: Manifest = {
  name: "Doway",
  featured: true,
  models: ["X Note", "FW920"],
  tier: 3,
  localKind: "files",
  defaultKind: "files",
  audioUpload: true,
  bluetoothFiles: true,
  hashedAudio: { types: ["audio/mpeg"], maxBytes: DOWAY_LIMIT },
  paths: [
    {
      id: "doway-gatt",
      name: "Doway Bluetooth",
      picker: "device",
      runtime: "local",
      flags: ["audio", "live", "directHardware"],
      experimental: true,
    },
  ],
};
