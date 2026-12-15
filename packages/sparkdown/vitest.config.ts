import { defineConfig } from "vitest/config";
import { durationShards } from "../../scripts/vitest-duration-shards.mjs";

const probe = process.env["SPARKDOWN_PROBE"] === "1";

export default defineConfig({
  test: {
    sequence: durationShards(),
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    setupFiles: ["test/corpus/recordingSetup.ts"],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/out/**",
      ...(probe ? [] : ["test/luau-conformance/_probe.test.ts"]),
    ],
  },
});
