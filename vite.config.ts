import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    // Keep U+2032 available even when the first steal is scored offline.
    assetsInlineLimit(filePath) {
      if (/yomogi-japanese-400-normal-59\.woff2$/.test(filePath)) return true;
    },
    sourcemap: true
  }
});
