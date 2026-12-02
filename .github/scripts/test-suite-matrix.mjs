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

export function maxWorkers(script = fs.readFileSync(PACKAGES_SCRIPT, "utf8")) {
  const count = script.match(/--maxWorkers\b/g)?.length ?? 0;
  if (count !== 1) throw new Error(`vitest-packages.sh sets --maxWorkers ${count} times, not once`);
  const value = /--maxWorkers(?:=|\s+)([^\s"']*)/.exec(script)?.[1] ?? "";
  const workers = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(workers)) throw new Error(`vitest-packages.sh sets --maxWorkers=${value}; the shard budget reads only a whole number of workers`);
  return workers;
}

export function configWorkers(config, workers) {
  const mentions = config.match(/fileParallelism/g)?.length ?? 0;
  if (!mentions) return workers;
  const settings = [...config.matchAll(/(?<![\w"'])fileParallelism\s*:\s*(true|false)\b/g)];
  if (settings.length !== 1 || mentions !== 1) throw new Error("the config sets fileParallelism in a form the shard budget cannot read; write it once as fileParallelism: true or fileParallelism: false");
  return settings[0][1] === "false" ? 1 : workers;
}

export function trackedVitestPackages(root = ROOT) {
  const configs = execFileSync("git", ["ls-files", "-z", "--", "*vitest.config.ts", "**/vitest.config.ts"], { cwd: root, encoding: "utf8", windowsHide: true })
    .split("\0")
    .filter((file) => file && !file.includes("node_modules/"));
  return [...new Set(configs.map((file) => path.posix.dirname(file)))].sort();
}
