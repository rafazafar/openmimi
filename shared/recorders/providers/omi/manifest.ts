import type { Manifest } from "../contract";
export const manifest: Manifest = {
  webhookMode: "live",
  name: "Omi",
  models: ["Pendant", "Glass Dev Kit", "DevKit"],
  tier: 1,
  localKind: "live",
  webhookSecret: "OMI_WEBHOOK_SECRET",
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
    {
      id: "omi-gatt",
      name: "Omi BLE",
      picker: "device",
      runtime: "local",
      flags: ["audio", "live", "directHardware"],
    },
  ],
};
