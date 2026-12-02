import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const WORKFLOW = path.join(ROOT, ".github", "workflows", "test-suite.yml");

export function readMatrix(workflow = fs.readFileSync(WORKFLOW, "utf8")) {
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s+include:\s*$/.test(line));
  if (start < 0) throw new Error("test-suite.yml declares no include matrix");
  const jobs = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^\s+-\s+\{\s*package:\s*(\S+),\s*shard:\s*(\d+),\s*shards:\s*(\d+)\s*\}\s*$/.exec(line);
    if (item) jobs.push({ package: item[1], shard: Number(item[2]), shards: Number(item[3]) });
    else if (!/^\s*#/.test(line)) break;
  }
  if (!jobs.length) throw new Error("the include matrix lists no job");
  return jobs;
}

export function runVitestStep(workflow = fs.readFileSync(WORKFLOW, "utf8")) {
  const start = workflow.indexOf("- name: Run vitest");
  const end = workflow.indexOf("- name: Require summary lines");
  if (start < 0 || end < start) throw new Error("test-suite.yml has no Run vitest step before its summary check");
  return workflow.slice(start, end);
}

export function maxWorkers(step = runVitestStep()) {
  const flags = [...step.matchAll(/--maxWorkers(?:=|\s+)(\S+)/g)].map((flag) => flag[1].replace(/^["']|["']$/g, ""));
  if (flags.length !== 1) throw new Error(`the Run vitest step sets --maxWorkers ${flags.length} times, not once`);
  if (!/^[1-9]\d*$/.test(flags[0])) throw new Error(`the Run vitest step sets --maxWorkers=${flags[0]}; the shard budget reads only a whole number of workers`);
  return Number(flags[0]);
}

export function configWorkers(config, workers) {
  return /\bfileParallelism\s*:\s*false\b/.test(config) ? 1 : workers;
}

export function trackedVitestPackages(root = ROOT) {
  const configs = execFileSync("git", ["ls-files", "-z", "--", "*vitest.config.ts", "**/vitest.config.ts"], { cwd: root, encoding: "utf8", windowsHide: true })
    .split("\0")
    .filter((file) => file && !file.includes("node_modules/"));
  return [...new Set(configs.map((file) => path.posix.dirname(file)))].sort();
}
