import { defineConfig } from "vitest/config";
import { DurationSequencer } from "../../scripts/vitest-duration-shards.mjs";

const probe = process.env["SPARKDOWN_PROBE"] === "1";

export default defineConfig({
  test: {
    sequence: { sequencer: DurationSequencer },
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/out/**",
      ...(probe ? [] : ["test/luau-conformance/_probe.test.ts"]),
    ],
  },
});
