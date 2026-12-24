import type { Manifest } from "../contract";
export const manifest: Manifest = {
  featured: true,
  audioUpload: true,
  name: "Comu",
  models: ["Action Pro", "Comulytic Note Pro"],
  tier: 1,
  defaultKind: "notes",
  credential: "COMU_API_KEY",
  preview: true,
  paths: [{ id: "comu-rest", name: "Comu", runtime: "worker", flags: ["transcript", "summary"] }],
};
