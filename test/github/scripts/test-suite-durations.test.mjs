import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DurationSequencer, partition, readDurations, weigh } from "../../../scripts/vitest-duration-shards.mjs";
import { combine, parseLog, sequencedPackages } from "../../../scripts/refresh-test-durations.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SHARD_BUDGET_MINUTES = 10;
const WORKERS = 2;

{
  const known = { "a.test.ts": 9, "b.test.ts": 7, "c.test.ts": 5, "d.test.ts": 3, "e.test.ts": 1 };
  const files = ["e.test.ts", "c.test.ts", "new.test.ts", "a.test.ts", "d.test.ts", "b.test.ts"];
  for (let count = 1; count <= 8; count++) {
    const shards = partition(files, known, count);
    assert.equal(shards.length, count);
    assert.deepEqual(shards.flatMap((s) => s.files).sort(), [...files].sort(), `${count} shards hold every file exactly once`);
    assert.deepEqual(partition([...files].reverse(), known, count), shards, `${count} shards do not depend on the input order`);
  }
  assert.deepEqual(partition(files, known, 2).map((s) => s.load), [15, 15], "greedy packing balances the recorded durations");
  assert.equal(weigh(files, known).find((w) => w.file === "new.test.ts").weight, 5, "a file with no recorded duration weighs the median");
  assert.deepEqual(weigh(["x", "y"], {}).map((w) => w.weight), [1, 1], "a package with no recorded durations weighs every file alike");
  assert.throws(() => partition(files, known, 0), /positive integer/);
}

{
  const pkgRoot = path.join(root, "packages", "sparkdown");
  const durations = readDurations()["packages/sparkdown"];
  const [heavy, light] = Object.entries(durations).sort((a, b) => b[1] - a[1]).map(([file]) => file).filter((_, i, a) => i === 0 || i === a.length - 1);
  const spec = (file) => ({ moduleId: path.join(pkgRoot, file), project: { name: "" } });
  const ctx = (index, count, failed = new Set()) => ({
    config: { root: pkgRoot, shard: { index, count } },
    cache: { getFileTestResults: (key) => (failed.has(key) ? { failed: true } : undefined) },
  });
  const specs = [spec(light), spec("test/unrecorded.test.ts"), spec(heavy)];
  const one = await new DurationSequencer(ctx(1, 2)).shard(specs);
  const two = await new DurationSequencer(ctx(2, 2)).shard(specs);
  assert.deepEqual([...one, ...two].map((s) => s.moduleId).sort(), specs.map((s) => s.moduleId).sort(), "the sequencer's shards hold every spec exactly once");
  assert.deepEqual(one.map((s) => s.moduleId), [spec(heavy).moduleId], "the heaviest recorded file fills a shard alone");
  const sorted = await new DurationSequencer(ctx(1, 1)).sort(specs);
  assert.equal(sorted[0].moduleId, spec(heavy).moduleId, "the longest file runs first");
  const failedFirst = await new DurationSequencer(ctx(1, 1, new Set([`:${light}`]))).sort(specs);
  assert.equal(failedFirst[0].moduleId, spec(light).moduleId, "a file that failed last time runs first");
}

{
  const log = [
    "\x1b[1m RUN \x1b[22m v2.1.9 /home/runner/work/impower/impower/packages/sparkdown",
    "",
    " ✓ test/a.test.ts (3 tests) 4000ms",
    "   ✓ a > slow case 3900ms",
    " ✓ test/b.test.ts (1 test)",
    " × test/c.test.ts (2 tests | 1 failed) 1000ms",
    "",
    " Test Files  1 failed | 2 passed (3)",
    "   Duration  10.00s (transform 0.50s, setup 0ms, collect 1.50s, tests 5.00s, environment 500ms, prepare 500ms)",
  ].join("\n");
  const parsed = parseLog(log, ["packages/spark-engine", "packages/sparkdown"]);
  assert.equal(parsed.pkg, "packages/sparkdown");
  assert.deepEqual(Object.fromEntries(parsed.files), { "test/a.test.ts": 5, "test/b.test.ts": 1, "test/c.test.ts": 2 }, "each file carries its share of the collect, environment, prepare, setup and transform time");
  assert.equal(parseLog(log, ["impower-dev"]), undefined, "a log of a package without the sequencer is skipped");
  const second = { pkg: "packages/sparkdown", files: new Map([["test/a.test.ts", 7]]) };
  assert.deepEqual(combine([parsed, second]), { "packages/sparkdown": { "test/a.test.ts": 6, "test/b.test.ts": 1, "test/c.test.ts": 2 } }, "runs are averaged per file");
}

{
  const durations = readDurations();
  const packages = sequencedPackages(root);
  assert.ok(packages.length > 0, "at least one vitest.config.ts uses DurationSequencer");
  assert.deepEqual(Object.keys(durations).sort(), packages, "scripts/test-durations.json records exactly the packages whose vitest.config.ts uses DurationSequencer");

  const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "test-suite.yml"), "utf8");
  const shardCounts = new Map();
  for (const m of workflow.matchAll(/-\s+\{\s*package:\s*(\S+),\s*shard:\s*\d+,\s*shards:\s*(\d+)\s*\}/g)) shardCounts.set(m[1], Number(m[2]));
  const serial = new Set(["impower-dev"]);
  for (const pkg of packages) {
    const count = shardCounts.get(pkg);
    assert.ok(count, `${pkg} is in the Test Suite matrix`);
    const known = durations[pkg];
    const loads = partition(Object.keys(known), known, count).map((s) => s.load / 60 / (serial.has(pkg) ? 1 : WORKERS));
    const heaviest = Math.max(...loads);
    assert.ok(heaviest <= SHARD_BUDGET_MINUTES,
      `${pkg}'s heaviest of ${count} shards holds ${heaviest.toFixed(1)} minutes of recorded test time per worker, over the ${SHARD_BUDGET_MINUTES}-minute budget; raise its shard count in test-suite.yml and in test-suite-matrix.test.mjs`);
  }
}

console.log("PASS: duration-weighted shards cover every file once and keep each sequenced package's shards within budget");
