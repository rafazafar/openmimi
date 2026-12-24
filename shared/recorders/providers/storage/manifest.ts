import type { Manifest } from "../contract";
export const manifest: Manifest = {
  name: "USB / SD",
  models: ["ZOOM", "Sony", "QZT"],
  tier: 1,
  localKind: "files",
  storageFiles: true,
  defaultKind: "files",
  paths: [{ id: "storage-files", name: "USB / SD", runtime: "local", flags: ["audio"] }],
};
