import type { Manifest } from "../contract";
export const manifest: Manifest = {
  name: "OneMira",
  models: ["C1"],
  tier: 2,
  defaultKind: "sessions",
  credential: "ONEMIRA_MCP_TOKEN",
  endpoint: true,
  paths: [
    {
      id: "onemira-okf",
      name: "OneMira OKF",
      runtime: "local",
      flags: ["audio", "transcript", "summary"],
      bridge: true,
    },
    {
      id: "onemira-mcp",
      name: "OneMira MCP",
      runtime: "both",
      flags: ["transcript", "summary"],
      bridge: true,
    },
  ],
};
