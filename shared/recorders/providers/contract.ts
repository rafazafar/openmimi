import type { Capabilities, RecorderDescriptor } from "../types";
export type Manifest = {
  name: string;
  models: string[];
  tier: RecorderDescriptor["tier"];
  defaultKind: string;
  localKind?: string;
  webhookSecret?: string;
  webhookMode?: "live" | "organization";
  featured?: boolean;
  audioUpload?: boolean;
  /** Some recorders store raw Opus packets without the Ogg container. */
  rawOpus?: boolean;
  bridgeExample?: (paths: readonly string[], local: boolean) => string;
  storageFiles?: boolean;
  /** Browser Bluetooth library with a separate project for each recording. */
  bluetoothFiles?: boolean;
  hashedAudio?: { types: string[]; maxBytes?: number };
  extraKinds?: string[];
  dates?: string[];
  preview?: boolean;
  opaqueId?: boolean;
  endpoint?: boolean;
  toolMapping?: boolean;
  tags?: boolean;
  summaryChoice?: boolean;
  audioHosts?: boolean;
  oauth?: boolean;
  credential?: string;
  paths: {
    id: string;
    name: string;
    picker?: "device" | "clip" | "okf";
    runtime: RecorderDescriptor["runtime"];
    flags: (keyof Capabilities)[];
    experimental?: boolean;
    unofficial?: boolean;
    bridge?: boolean;
  }[];
};
