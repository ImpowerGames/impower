import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    runner: fileURLToPath(new URL("./vitest-runner.mjs", import.meta.url)),
    testTimeout: 600_000,
    setupFiles: ["test/setup.ts"],
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**"],
  },
});
