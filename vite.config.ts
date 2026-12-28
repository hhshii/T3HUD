import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { t3CustomFrontendPlugin } from "./scripts/t3-asar-plugin.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "dist");

export default defineConfig({
  plugins: [
    t3CustomFrontendPlugin({
      projectRoot: __dirname,
      distDir: DIST_DIR,
    }),
  ],
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  build: {
    outDir: path.join(DIST_DIR, "t3-plugin", "ui"),
    emptyOutDir: true,
    target: "es2022",
    cssCodeSplit: false,
    lib: {
      entry: path.resolve(__dirname, "src/ui/index.tsx"),
      formats: ["iife"],
      name: "__T3PluginUiBundle",
      fileName: () => "t3-plugin-ui.js",
    },
    rolldownOptions: {
      onwarn(warning, defaultHandler) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE") return;
        defaultHandler(warning);
      },
      output: {
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((n) => n.endsWith(".css"))) {
            return "t3-plugin-ui.css";
          }
          return "[name][extname]";
        },
      },
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
  lint: {
    ignorePatterns: ["dist/**"],
  },
  fmt: {
    ignorePatterns: ["dist/**"],
  },
});
