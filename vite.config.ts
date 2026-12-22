import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [react()], build: { /* Pages behind a public link load these too, and only /p opens without signing in. */ assetsDir: "p/assets" } });
