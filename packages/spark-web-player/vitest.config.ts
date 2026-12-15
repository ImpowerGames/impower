import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { durationShards } from "../../scripts/vitest-duration-shards.mjs";

export default defineConfig({
  resolve: {
    alias: [
      { find: /^react(-dom)?$/, replacement: "preact/compat" },
      { find: /^react\/jsx-runtime$/, replacement: "preact/jsx-runtime" },
    ],
    mainFields: ["module", "main"],
  },
  test: {
    runner: fileURLToPath(new URL("../../scripts/vitest-rpc-safe-runner.mjs", import.meta.url)),
    sequence: durationShards(),
    environment: "jsdom",
    setupFiles: ["test/setup.ts", "test/setupGlobalsGuard.ts"],
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/out/**"],
    server: {
      deps: {
        inline: [
          /@radix-ui\//,
          /@floating-ui\/react-dom/,
          /react-remove-scroll/,
          /react-style-singleton/,
          /use-callback-ref/,
          /use-sidecar/,
        ],
      },
    },
  },
});
