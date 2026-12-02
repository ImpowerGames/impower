import { defineConfig } from "vitest/config";
import { DurationSequencer } from "../../scripts/vitest-duration-shards.mjs";

export default defineConfig({
  test: {
    sequence: { sequencer: DurationSequencer },
    environment: "node",
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/out/**"],
    pool: "threads",
  },
});
