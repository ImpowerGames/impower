import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SIZE_LIMITS_BASELINE_FILE,
  measureOverLimit,
  readBaseline,
  recordBaseline,
  tightenBaseline,
  uncoveredCounts,
} from "./size-limits.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const [mode, ...extra] = process.argv.slice(2);
if (extra.length > 0 || (mode !== undefined && mode !== "--record")) {
  console.error("usage: npm run lint:size-baseline [-- --record]");
  process.exit(2);
}

const measured = await measureOverLimit(ROOT);
const baseline =
  mode === "--record"
    ? recordBaseline(measured)
    : tightenBaseline(readBaseline(), measured);
writeFileSync(SIZE_LIMITS_BASELINE_FILE, `${JSON.stringify(baseline, null, 2)}\n`);
console.log(`${Object.keys(baseline).length} files in the size limits baseline`);

const uncovered = uncoveredCounts(baseline, measured);
if (uncovered.length > 0) {
  console.error(
    `Over the limit and not raised here; split the code instead:\n${uncovered.join("\n")}`,
  );
  process.exitCode = 1;
}
