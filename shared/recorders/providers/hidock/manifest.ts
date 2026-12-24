import type { Manifest } from "../contract";
export const manifest: Manifest = {
  name: "HiDock",
  models: ["H1E", "P1"],
  tier: 3,
  localKind: "files",
  defaultKind: "files",
  paths: [
    {
      id: "hidock-jensen",
      name: "HiDock Jensen",
      picker: "device",
      runtime: "local",
      flags: ["audio", "directHardware"],
      experimental: true,
    },
  ],
};
