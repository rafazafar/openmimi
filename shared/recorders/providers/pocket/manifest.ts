import type { Manifest } from "../contract";
export const manifest: Manifest = {
  webhookMode: "organization",
  name: "HeyPocket / Pocket",
  models: ["PKT01"],
  tier: 1,
  localKind: "files",
  webhookSecret: "POCKET_WEBHOOK_SECRET",
  defaultKind: "recordings",
  credential: "POCKET_API_KEY",
  tags: true,
  dates: ["recordings"],
  summaryChoice: true,
  audioHosts: true,
  paths: [
    {
      id: "pocket-rest",
      name: "HeyPocket API",
      runtime: "worker",
      flags: ["transcript", "summary", "audio"],
    },
    {
      id: "pocket-push",
      name: "HeyPocket webhooks",
      runtime: "worker",
      flags: ["transcript", "summary", "webhooks"],
    },
    {
      id: "pocket-libre",
      name: "Pocket BLE / Wi-Fi",
      picker: "device",
      runtime: "local",
      flags: ["audio", "directHardware"],
      unofficial: true,
    },
  ],
};
