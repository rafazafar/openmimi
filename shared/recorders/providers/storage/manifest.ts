import type { Manifest } from "../contract";
export const manifest: Manifest = {
  featured: true,
  name: "USB / SD",
  models: ["ZOOM", "Sony", "QZT"],
  tier: 1,
  localKind: "files",
  storageFiles: true,
  hashedAudio: { types: ["audio/wav", "audio/mpeg"] },
  defaultKind: "files",
  paths: [{ id: "storage-files", name: "USB / SD", runtime: "local", flags: ["audio"] }],
};
