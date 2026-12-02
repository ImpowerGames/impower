import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "test-suite.yml"), "utf8");
const script = fs.readFileSync(path.join(root, ".github", "scripts", "vitest-packages.sh"), "utf8");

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

const expectedGroups = {
  "small packages": [
    "packages/codemirror-vscode-lsp-client",
    "packages/impower-ui",
    "packages/jsonrpc",
    "packages/opfs-workspace",
    "packages/spark-debug-adapter",
    "packages/spark-editor-protocol",
    "packages/spark-morph",
    "packages/sparkle-screen-renderer",
    "vscode-sparkdown",
  ],
};
const expectedShards = { "packages/sparkdown": 4, "packages/spark-engine": 3, "packages/spark-web-player": 2, "packages/sparkdown-document-views": 2 };

const groups = jobs.filter((job) => job.packages.length > 1 || job.name);
assert.deepEqual(Object.fromEntries(groups.map((job) => [job.name, [...job.packages].sort()])), expectedGroups,
  "the named matrix entries run exactly the agreed packages together");
for (const job of groups) assert.equal(job.shards, 1, `${job.name} runs its packages unsharded`);

const shardsOf = new Map();
for (const job of jobs) {
  for (const pkg of job.packages) {
    const seen = shardsOf.get(pkg) ?? [];
    assert.ok(seen.every((other) => other.packages.join(" ") === job.packages.join(" ")), `${pkg} appears in one matrix entry`);
    shardsOf.set(pkg, [...seen, job]);
  }
}
for (const [pkg, list] of shardsOf) {
  const n = list[0].shards;
  assert.ok(list.every((job) => job.shards === n), `${pkg} declares one shard count`);
  assert.deepEqual(list.map((job) => job.shard).sort((x, y) => x - y), Array.from({ length: n }, (_, i) => i + 1),
    `${pkg} lists shards 1..${n} exactly once`);
  assert.equal(n, expectedShards[pkg] ?? 1, `${pkg} runs as the agreed number of shards`);
}
const matrix = [...shardsOf.keys()];

const jobBlocks = workflow.split(/\r?\n(?=  [A-Za-z0-9_-]+:\s*$)/m);
const vitestBlocks = jobBlocks.filter((block) => /vitest run|vitest-packages\.sh run/.test(block));
assert.equal(vitestBlocks.length, 2, "the package matrix and the Luau corpus gate are the two jobs that run vitest");
for (const block of vitestBlocks) {
  const job = /^\s*([A-Za-z0-9_-]+):/.exec(block)[1];
  const summary = /- name: Require summary lines\n\s+if: always\(\)\n\s+env:\n\s+PACKAGES: (.+)\n\s+run: bash \.github\/scripts\/vitest-packages\.sh check\n/.exec(block);
  assert.ok(summary, `${job} checks its vitest logs with vitest-packages.sh check under if: always()`);
}
const vitestJob = vitestBlocks.find((block) => block.includes("vitest-packages.sh run"));
assert.ok(vitestJob, "the package matrix runs vitest through vitest-packages.sh run");
assert.ok(vitestJob.includes("PACKAGES: ${{ matrix.package }}\n          SHARD: ${{ matrix.shard }}/${{ matrix.shards }}\n        run: bash .github/scripts/vitest-packages.sh run"),
  "the Run vitest step binds PACKAGES and SHARD to the matrix entry");
assert.match(vitestJob, /PACKAGES: \$\{\{ matrix\.package \}\}\n\s+run: bash \.github\/scripts\/vitest-packages\.sh check/, "the summary step checks the matrix entry's packages");
assert.match(script, /npx vitest run [^\n]*--shard="\$\{SHARD/, "vitest-packages.sh passes the shard to vitest");
const luau = vitestBlocks.find((block) => block !== vitestJob);
assert.match(luau, /tee "\$RUNNER_TEMP\/vitest-logs\/packages\/sparkdown\/vitest\.log"/, "the Luau corpus gate writes the log its summary step reads");
assert.match(luau, /PACKAGES: packages\/sparkdown\n/, "the Luau corpus gate checks the sparkdown log");

const tracked = execFileSync("git", ["ls-files", "-z", "--", "*vitest.config.ts", "**/vitest.config.ts"], { cwd: root, encoding: "utf8", windowsHide: true })
  .split("\0").filter(Boolean)
  .filter((file) => !file.includes("node_modules/"))
  .map((file) => path.posix.dirname(file));

assert.ok(tracked.length > 0, "git tracks at least one vitest.config.ts");
assert.deepEqual([...matrix].sort(), [...new Set(tracked)].sort(),
  "the package matrix in test-suite.yml must list exactly the directories with a tracked vitest.config.ts");
console.log(`PASS: test-suite.yml matrix covers the ${tracked.length} tracked vitest.config.ts directories in ${jobs.length} jobs`);
