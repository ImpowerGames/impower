#!/usr/bin/env node

import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundleBench } from "../../../scripts/bench/benchLauncher.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..", "..");

if (process.argv.length > 2) {
  throw new Error(`Unknown argument: ${process.argv[2]}`);
}

const scratch = mkdtempSync(path.join(os.tmpdir(), "pack-corpus-"));
try {
  const outfile = await bundleBench(path.join(HERE, "corpusBuild.ts"), scratch);
  const { main } = await import(pathToFileURL(outfile).href);
  main(REPO);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
