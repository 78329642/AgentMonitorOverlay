import { build } from "vite";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
const here = fileURLToPath(new URL(".", import.meta.url));
await build({
  root: resolve(here, "../packages/ui"), configFile: false, publicDir: false,
  build: { target: "chrome95", outDir: resolve(here, "../release/direct/assets"), emptyOutDir: true,
    rollupOptions: { input: resolve(here, "../packages/ui/src/devices/mobile.tsx"), output: { format:"iife", entryFileNames:"main.js", assetFileNames:"main[extname]" } } },
});
