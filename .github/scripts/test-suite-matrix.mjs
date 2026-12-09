import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const WORKFLOW = path.join(ROOT, ".github", "workflows", "test-suite.yml");
export const PACKAGES_SCRIPT = path.join(ROOT, ".github", "scripts", "vitest-packages.sh");

export function readMatrix(workflow = fs.readFileSync(WORKFLOW, "utf8")) {
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s+include:\s*$/.test(line));
  if (start < 0) throw new Error("test-suite.yml declares no include matrix");
  const jobs = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^\s+-\s+\{\s*(?:name:\s*([^,]+?),\s*)?package:\s*([^,]+?),\s*shard:\s*(\d+),\s*shards:\s*(\d+)\s*\}\s*$/.exec(line);
    if (item) jobs.push({ name: item[1], packages: item[2].split(/\s+/), shard: Number(item[3]), shards: Number(item[4]) });
    else if (!/^\s*#/.test(line)) break;
  }
  if (!jobs.length) throw new Error("the include matrix lists no job");
  return jobs;
}

export function shardCounts(jobs = readMatrix()) {
  const counts = new Map();
  for (const job of jobs) for (const pkg of job.packages) counts.set(pkg, job.shards);
  return counts;
}

export function runVitestStep(workflow = fs.readFileSync(WORKFLOW, "utf8")) {
  const start = workflow.indexOf("- name: Run vitest");
  const end = workflow.indexOf("- name: Require summary lines");
  if (start < 0 || end < start) throw new Error("test-suite.yml has no Run vitest step before its summary check");
  return workflow.slice(start, end);
}

export function trackedVitestPackages(root = ROOT) {
  const configs = execFileSync("git", ["ls-files", "-z", "--", "*vitest.config.ts", "**/vitest.config.ts"], { cwd: root, encoding: "utf8", windowsHide: true })
    .split("\0")
    .filter((file) => file && !file.includes("node_modules/"));
  return [...new Set(configs.map((file) => path.posix.dirname(file)))].sort();
}
