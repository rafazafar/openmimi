import type { Manifest } from "../contract";
export const manifest: Manifest = {
  name: "Seeed",
  models: ["reSpeaker Clip"],
  tier: 2,
  defaultKind: "files",
  paths: [
    {
      id: "clip-usb",
      name: "Seeed reSpeaker Clip",
      runtime: "local",
      flags: ["audio", "directHardware"],
      bridge: true,
    },
  ],
};
