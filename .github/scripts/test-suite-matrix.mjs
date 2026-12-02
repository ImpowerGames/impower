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
