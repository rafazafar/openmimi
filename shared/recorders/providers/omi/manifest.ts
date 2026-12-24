import type { Manifest } from "../contract";
export const manifest: Manifest = {
  name: "Omi",
  models: ["Pendant", "Glass Dev Kit", "DevKit"],
  tier: 1,
  defaultKind: "conversations",
  credential: "OMI_API_KEY",
  extraKinds: ["memories", "daily-summaries"],
  dates: ["conversations", "daily-summaries"],
  paths: [
    { id: "omi-rest", name: "Omi Developer API", runtime: "worker", flags: ["transcript", "summary"] },
    {
      id: "omi-push",
      name: "Omi webhooks",
      runtime: "worker",
      flags: ["transcript", "summary", "audio", "live", "webhooks"],
    },
    { id: "omi-gatt", name: "Omi BLE", runtime: "local", flags: ["audio", "live", "directHardware"] },
  ],
};
