import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const page = (name: string) => new URL(name, import.meta.url).pathname;
/** Not minified, so that the people who review the extension can read it. */
export default defineConfig({
  root: import.meta.dirname, base: "./", plugins: [react()],
  build: {
    outDir: "dist", emptyOutDir: true, minify: false, modulePreload: false, target: "chrome120",
    rollupOptions: { input: { popup: page("popup.html"), setup: page("setup.html"), recorder: page("recorder.html"), background: page("background.ts") }, output: { entryFileNames: "[name].js", chunkFileNames: "[name].js", assetFileNames: "[name][extname]" } },
  },
});
