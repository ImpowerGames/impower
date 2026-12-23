#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundleBench, count, value } from "./benchLauncher.mjs";

export function parseArgs(args) {
  const out = { scenes: 280, edits: 10, warmup: 3 };
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    switch (name) {
      case "--scenes":
        out.scenes = count(value(args, i++, name), name, 2);
        break;
      case "--edits":
        out.edits = count(value(args, i++, name), name, 1);
        break;
      case "--warmup":
        out.warmup = count(value(args, i++, name), name, 0);
        break;
      default:
        throw new Error(`unknown argument ${name}`);
    }
  }
  return out;
}

async function main(args) {
  const config = parseArgs(args);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-compiler-profile-"));
  try {
    const script = await bundleBench("compilerProfile.ts", scratch, null);
    const run = spawnSync(process.execPath, ["--max-old-space-size=4096", script, JSON.stringify(config)], {
      stdio: "inherit",
      windowsHide: true,
    });
    process.exitCode = run.status === 0 ? 0 : 1;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
