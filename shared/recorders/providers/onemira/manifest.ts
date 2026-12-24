import type { Manifest } from "../contract";
export const manifest: Manifest = {
  bridgeExample: (_, local) => (local ? "onemira SESSION_ID" : "okf SESSION.md"),
  name: "OneMira",
  models: ["C1"],
  tier: 2,
  localKind: "sessions",
  defaultKind: "sessions",
  credential: "ONEMIRA_MCP_TOKEN",
  endpoint: true,
  paths: [
    {
      id: "onemira-okf",
      name: "OneMira OKF",
      picker: "okf",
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
