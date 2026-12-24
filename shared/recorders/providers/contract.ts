import type { Capabilities, RecorderDescriptor } from "../types";
export type Manifest = {
  name: string;
  models: string[];
  tier: RecorderDescriptor["tier"];
  defaultKind: string;
  extraKinds?: string[];
  dates?: string[];
  preview?: boolean;
  opaqueId?: boolean;
  endpoint?: boolean;
  toolMapping?: boolean;
  tags?: boolean;
  summaryChoice?: boolean;
  audioHosts?: boolean;
  credential?: string;
  paths: {
    id: string;
    name: string;
    runtime: RecorderDescriptor["runtime"];
    flags: (keyof Capabilities)[];
    experimental?: boolean;
    unofficial?: boolean;
    bridge?: boolean;
  }[];
};
