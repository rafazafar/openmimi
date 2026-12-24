import type { Manifest } from "../contract";
export const manifest: Manifest = {
  name: "Seeed",
  models: ["reSpeaker Clip"],
  tier: 2,
  localKind: "files",
  defaultKind: "files",
  paths: [
    {
      id: "clip-usb",
      name: "Seeed reSpeaker Clip",
      picker: "clip",
      runtime: "local",
      flags: ["audio", "directHardware"],
      bridge: true,
    },
  ],
};
