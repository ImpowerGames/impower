#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundleBench, count, value } from "./benchLauncher.mjs";

export function parseDefineFormBenchArgs(args) {
  const out = { count: 100, pairs: 5, prelude: false, edits: 0, scenes: 30 };
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    switch (name) {
      case "--count":
        out.count = count(value(args, i++, name), name, 1);
        break;
      case "--pairs":
        out.pairs = count(value(args, i++, name), name, 1);
        break;
      case "--edits":
        out.edits = count(value(args, i++, name), name, 1);
        break;
      case "--scenes":
        out.scenes = count(value(args, i++, name), name, 0);
        break;
      case "--prelude":
        out.prelude = true;
        break;
      case "--json":
        out.json = value(args, i++, name);
        break;
      default:
        throw new Error(`unknown argument ${name}`);
    }
  }
  return out;
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export function summarize(samples) {
  const pairs = samples.map(({ keyword, brace }) => ({
    keyword,
    brace,
    ratio: brace.cpuMs / keyword.cpuMs,
    heapRatio: brace.heapMB / keyword.heapMB,
  }));
  return {
    pairs,
    medianRatio: median(pairs.map((pair) => pair.ratio)),
    medianHeapRatio: median(pairs.map((pair) => pair.heapRatio)),
  };
}

function runOnce(script, config) {
  const run = spawnSync(process.execPath, ["--max-old-space-size=4096", script, JSON.stringify(config)], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.status !== 0) throw new Error(`the ${config.form} run failed:\n${run.stderr}`);
  const result = JSON.parse(run.stdout.trim().split("\n").at(-1));
  if (result.errors.length > 0) throw new Error(`the ${config.form} form compiled with errors: ${result.errors.slice(0, 3).join(" | ")}`);
  return result;
}

async function main(args) {
  const options = parseDefineFormBenchArgs(args);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-define-form-bench-"));
  try {
    const script = await bundleBench("defineFormBench.ts", scratch, null);
    const samples = [];
    for (let i = 0; i < options.pairs; i++) {
      const order = i % 2 === 0 ? ["keyword", "brace"] : ["brace", "keyword"];
      const sample = {};
      for (const form of order) sample[form] = runOnce(script, { form, count: options.count, prelude: options.prelude, edits: options.edits, scenes: options.scenes });
      samples.push(sample);
      const { keyword, brace } = sample;
      console.log(
        `pair ${i + 1}: keyword ${keyword.cpuMs} ms cpu, ${keyword.heapMB} MB heap; brace ${brace.cpuMs} ms cpu, ${brace.heapMB} MB heap; ratio ${(brace.cpuMs / keyword.cpuMs).toFixed(2)}`,
      );
    }
    const summary = summarize(samples);
    console.log(`median cpu ratio (brace / keyword): ${summary.medianRatio.toFixed(2)}`);
    console.log(`median heap ratio (brace / keyword): ${summary.medianHeapRatio.toFixed(2)}`);
    if (options.json) fs.writeFileSync(path.resolve(options.json), JSON.stringify({ options, ...summary }, null, 2));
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
