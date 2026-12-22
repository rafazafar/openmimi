import { defineConfig } from "cf/config";

// The public website at openmimi.zafar.dev. It is separate from the app: no server code, and no access to recordings.
export default defineConfig({
  worker: {
    name: "openmimi-site",
    compatibilityDate: "2026-09-25",
    domains: ["openmimi.zafar.dev"],
    workersDev: false,
    previewUrls: false,
  },
});
