import { defineConfig } from "vitest/config";
import { durationShards } from "../../scripts/vitest-duration-shards.mjs";

export default defineConfig({
  test: {
    sequence: durationShards(),
    environment: "node",
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/out/**"],
    pool: "threads",
  },
});
