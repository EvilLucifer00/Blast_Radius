import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL("./src/frontend/", import.meta.url)),
  base: "./",
  build: {
    outDir: fileURLToPath(new URL("./dist/frontend/", import.meta.url)),
    emptyOutDir: true,
  },
});
