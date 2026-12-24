import type { Manifest } from "../contract";
export const manifest: Manifest = {
  name: "Plaud",
  models: ["Note", "Note Pro", "NotePin", "NotePin S"],
  tier: 1,
  localKind: "files",
  defaultKind: "files",
  credential: "PLAUD_MCP_ACCESS_TOKEN",
  dates: ["files"],
  paths: [
    { id: "plaud-mcp", name: "Plaud MCP", runtime: "both", flags: ["transcript", "summary"], bridge: true },
    { id: "plaud-cli", name: "Plaud CLI / Developer API", runtime: "local", flags: ["audio"], bridge: true },
    { id: "plaud-embedded", name: "Plaud Embedded SDK", runtime: "partner", flags: [] },
  ],
};
