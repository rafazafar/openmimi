import { credentials, sources } from "./test/recorders/providers.ts";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { providers } from "./test/providers.ts";

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      // Workers AI only exists on Cloudflare. Tests stand in for it.
      remoteBindings: false,
      main: "./worker/index.ts",
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        // Every outgoing request lands here, so tests never reach a real provider.
        outboundService: providers,
        d1Databases: ["MIGRATION_DB"],
        bindings: {
          // A developer's .dev.vars may point elsewhere.
          APP_URL: "https://mimi.test",
          ELEVENLABS_BASE_URL: "https://api.elevenlabs.io",
          OPENAI_BASE_URL: "https://router.test/v1/",
          SUMMARY_MODEL: "house-model",
          ENCRYPTION_KEY: "test:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
          RECORDER_SOURCES: sources,
          RECORDER_CREDENTIALS: credentials,
          APP_PASSWORD: "correct horse",
          ELEVENLABS_API_KEY: "el-test",
          OPENAI_API_KEY: "oa-test",
          MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    }),
  ],
  test: { include: ["test/**/*.test.ts"], setupFiles: ["./test/setup.ts"] },
}));
