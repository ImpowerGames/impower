import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { durationShards } from "../../scripts/vitest-duration-shards.mjs";

export default defineConfig({
  test: {
    runner: fileURLToPath(new URL("../../scripts/vitest-rpc-safe-runner.mjs", import.meta.url)),
    sequence: durationShards(),
    environment: "node",
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/out/**"],
    pool: "threads",
  },
});
