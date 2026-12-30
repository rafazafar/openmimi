import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: {
    // Public shares load these assets too.
    assetsDir: "p/assets",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules\/(react|react-dom|scheduler)\// },
            { name: "gsap", test: /node_modules\/gsap\// },
            { name: "icons", test: /node_modules\/@iconify(-icons)?\// },
          ],
        },
      },
    },
  },
});
