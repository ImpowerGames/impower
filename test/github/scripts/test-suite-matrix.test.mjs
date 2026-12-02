import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "test-suite.yml"), "utf8");

const lines = workflow.split(/\r?\n/);
const start = lines.findIndex((line) => /^\s+include:\s*$/.test(line));
assert.ok(start >= 0, "test-suite.yml declares an include matrix");
const jobs = [];
for (const line of lines.slice(start + 1)) {
  const item = /^\s+-\s+\{\s*(?:name:\s*([^,]+?),\s*)?package:\s*([^,]+?),\s*shard:\s*(\d+),\s*shards:\s*(\d+)\s*\}\s*$/.exec(line);
  if (item) jobs.push({ name: item[1], packages: item[2].split(/\s+/), shard: Number(item[3]), shards: Number(item[4]) });
  else if (!/^\s*#/.test(line)) break;
}
assert.ok(jobs.length > 0, "the include matrix lists at least one job");

for (const job of jobs.filter((job) => job.packages.length > 1)) {
  assert.ok(job.name, `the entry running ${job.packages.join(", ")} has a name`);
  assert.equal(job.shards, 1, `${job.name} runs its packages unsharded`);
}
const entries = new Map();
for (const job of jobs) {
  const key = job.packages.join(" ");
  entries.set(key, [...(entries.get(key) ?? []), job]);
}
const owners = new Map();
for (const key of entries.keys()) {
  for (const pkg of key.split(" ")) {
    assert.ok(!owners.has(pkg), `${pkg} appears in one matrix entry, found in "${owners.get(pkg)}" and "${key}"`);
    owners.set(pkg, key);
  }
}
const expectedShards = { "packages/sparkdown": 4, "packages/spark-engine": 3, "packages/spark-web-player": 2, "packages/sparkdown-document-views": 2 };
for (const [key, list] of entries) {
  const n = list[0].shards;
  assert.ok(list.every((job) => job.shards === n), `${key} declares one shard count`);
  assert.deepEqual(list.map((job) => job.shard).sort((x, y) => x - y), Array.from({ length: n }, (_, i) => i + 1),
    `${key} lists shards 1..${n} exactly once`);
  assert.equal(n, expectedShards[key] ?? 1, `${key} runs as the agreed number of shards`);
}
const matrix = [...owners.keys()];

const runVitest = workflow.slice(workflow.indexOf("- name: Run vitest"), workflow.indexOf("- name: Require summary lines"));
assert.ok(runVitest.includes("- name: Run vitest"), "test-suite.yml has a Run vitest step");
assert.ok(runVitest.includes("SHARD: ${{ matrix.shard }}/${{ matrix.shards }}"), "the Run vitest step binds SHARD to the matrix shard and shards");
assert.ok(runVitest.includes("PACKAGES: ${{ matrix.package }}"), "the Run vitest step binds PACKAGES to the matrix package list");
assert.match(runVitest, /for pkg in \$PACKAGES; do/, "the Run vitest step runs every listed package");
assert.match(runVitest, /npx vitest run [^\n]*--shard="\$SHARD"/, "the Run vitest step passes --shard=$SHARD to vitest");
const summary = workflow.slice(workflow.indexOf("- name: Require summary lines"), workflow.indexOf("- name: Upload log"));
assert.ok(summary.includes("PACKAGES: ${{ matrix.package }}"), "the Require summary lines step checks the same package list");

const tracked = execFileSync("git", ["ls-files", "-z", "--", "*vitest.config.ts", "**/vitest.config.ts"], { cwd: root, encoding: "utf8", windowsHide: true })
  .split("\0").filter(Boolean)
  .filter((file) => !file.includes("node_modules/"))
  .map((file) => path.posix.dirname(file));

assert.ok(tracked.length > 0, "git tracks at least one vitest.config.ts");
assert.deepEqual([...matrix].sort(), [...new Set(tracked)].sort(),
  "the package matrix in test-suite.yml must list exactly the directories with a tracked vitest.config.ts");
console.log(`PASS: test-suite.yml matrix covers the ${tracked.length} tracked vitest.config.ts directories in ${jobs.length} jobs`);
