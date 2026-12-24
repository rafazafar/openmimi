import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { WORKLET } from "../src/pcm.ts";

const page = (name: string) => new URL(name, import.meta.url).pathname;
/** Chrome does not let an extension run code that it makes itself, so this goes in as a file. */
const worklet: Plugin = {
  name: "worklet",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "pcm.js", source: WORKLET });
  },
};
/** Not minified, so that the people who review the extension can read it. */
export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  plugins: [react(), worklet],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    minify: false,
    modulePreload: false,
    target: "chrome123",
    rollupOptions: {
      input: {
        popup: page("popup.html"),
        setup: page("setup.html"),
        panel: page("panel.html"),
        recorder: page("recorder.html"),
        background: page("background.ts"),
      },
      output: { entryFileNames: "[name].js", chunkFileNames: "[name].js", assetFileNames: "[name][extname]" },
    },
  },
});
