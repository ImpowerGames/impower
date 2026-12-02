#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DURATIONS_FILE } from "./vitest-duration-shards.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE_LINE = /^ [✓×❯↓] (\S+\.(?:test|spec)\.[cm]?[jt]sx?) \([^)]*\)(?: (\d+)ms)?/u;
const RUN_LINE = /^\s*RUN\s+v\S+\s+(\S+)/;
const DURATION_LINE = /^\s*Duration\s+[\d.]+m?s\s+\((.*)\)/;
const PHASE = /(\w+) ([\d.]+)(m?s)/g;
const SEQUENCE_LINE = /^\s*sequence:\s*durationShards\(\),?\s*$/m;

export function usesDurationShards(config) {
  return SEQUENCE_LINE.test(config);
}

export function sequencedPackages(root = ROOT) {
  return execFileSync("git", ["ls-files", "-z", "--", "*vitest.config.ts", "**/vitest.config.ts"], { cwd: root, encoding: "utf8", windowsHide: true })
    .split("\0")
    .filter((file) => file && !file.includes("node_modules/"))
    .filter((file) => usesDurationShards(fs.readFileSync(path.join(root, file), "utf8")))
    .map((file) => path.posix.dirname(file))
    .sort();
}

export function parseLog(text, packages) {
  const lines = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/);
  const runPath = lines.map((line) => RUN_LINE.exec(line)?.[1]).find(Boolean);
  const pkg = runPath && packages.find((p) => runPath.replace(/\/+$/, "").endsWith(`/${p}`));
  if (!pkg) return undefined;
  const files = new Map();
  for (const line of lines) {
    const m = FILE_LINE.exec(line);
    if (m) files.set(m[1], Number(m[2] ?? 0) / 1000);
  }
  let overhead = 0;
  const phases = lines.map((line) => DURATION_LINE.exec(line)?.[1]).find(Boolean);
  if (phases && files.size) {
    for (const [, name, value, unit] of phases.matchAll(PHASE)) {
      if (name !== "tests") overhead += Number(value) / (unit === "ms" ? 1000 : 1);
    }
    overhead /= files.size;
  }
  return { pkg, files: new Map([...files].map(([file, seconds]) => [file, seconds + overhead])) };
}

export function combine(parsed) {
  const samples = new Map();
  for (const { pkg, files } of parsed) {
    if (!samples.has(pkg)) samples.set(pkg, new Map());
    const pkgSamples = samples.get(pkg);
    for (const [file, seconds] of files) pkgSamples.set(file, [...(pkgSamples.get(file) ?? []), seconds]);
  }
  const result = {};
  for (const pkg of [...samples.keys()].sort()) {
    const entries = [...samples.get(pkg)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    result[pkg] = Object.fromEntries(entries.map(([file, values]) => [file, Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10]));
  }
  return result;
}

export function collectRuns(candidates, { named, count, packages, readRun }) {
  const parsed = [];
  const used = [];
  for (const run of candidates) {
    if (!named && used.length >= count) break;
    const found = readRun(run).map((text) => parseLog(text, packages)).filter(Boolean);
    if (!found.length) {
      if (named) throw new Error(`Run ${run} has no vitest log of ${packages.join(", ")}`);
      continue;
    }
    parsed.push(...found);
    used.push(run);
  }
  if (!used.length) throw new Error(`No run among ${candidates.length} has vitest logs of ${packages.join(", ")}`);
  return { parsed, used };
}

function gh(args) {
  return execFileSync("gh", args, { cwd: ROOT, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
}

function successfulMainRuns(limit) {
  const out = gh(["run", "list", "--workflow", "Test Suite", "--branch", "main", "--event", "push", "--status", "success", "--limit", String(limit), "--json", "databaseId", "--jq", ".[].databaseId"]);
  return out.trim().split(/\s+/).filter(Boolean);
}

function download(run, dir) {
  try {
    gh(["run", "download", run, "--pattern", "vitest-[0-9]*", "--dir", dir]);
    return true;
  } catch (error) {
    if (/no valid artifacts/i.test(`${error.stderr ?? ""}${error.message}`)) return false;
    throw error;
  }
}

function logFiles(dir) {
  return fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => path.basename(f) === "vitest.log").map((f) => path.join(dir, f));
}

function main(argv) {
  const runs = [];
  let count = 3;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--run" && argv[i + 1]) runs.push(argv[++i]);
    else if (argv[i] === "--runs" && argv[i + 1]) count = Number(argv[++i]);
    else throw new Error(`Unknown argument ${argv[i]}; use --run <id> (repeatable) or --runs <n>`);
  }
  if (!Number.isSafeInteger(count) || count < 1) throw new Error(`--runs must be a positive integer, not ${count}`);
  const named = runs.length > 0;
  const candidates = named ? runs : successfulMainRuns(Math.max(count * 10, 30));
  const packages = sequencedPackages();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "test-durations-"));
  try {
    const readRun = (run) => {
      const dir = path.join(scratch, run);
      return download(run, dir) ? logFiles(dir).map((log) => fs.readFileSync(log, "utf8")) : [];
    };
    const { parsed, used } = collectRuns(candidates, { named, count, packages, readRun });
    const durations = combine(parsed);
    const missing = packages.filter((pkg) => !durations[pkg] || !Object.keys(durations[pkg]).length);
    if (missing.length) throw new Error(`No file durations found for ${missing.join(", ")} in runs ${used.join(", ")}`);
    fs.writeFileSync(DURATIONS_FILE, `${JSON.stringify(durations, null, 2)}\n`);
    console.log(`Wrote ${path.relative(ROOT, DURATIONS_FILE)} from runs ${used.join(", ")}: ${packages.map((pkg) => `${pkg} ${Object.keys(durations[pkg]).length} files`).join(", ")}`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
