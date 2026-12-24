import type { Manifest } from "../contract";
export const manifest: Manifest = {
  name: "Nothing",
  models: ["Ear (note)"],
  tier: 2,
  defaultKind: "notes",
  credential: "ESSENTIAL_MCP_TOKEN",
  opaqueId: true,
  endpoint: true,
  toolMapping: true,
  paths: [
    {
      id: "essential-mcp",
      name: "Nothing Essential MCP",
      runtime: "worker",
      flags: ["transcript", "summary"],
    },
  ],
};
