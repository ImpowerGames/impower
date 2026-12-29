import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DURATION_SHARDS_ENV, DurationSequencer, durationShards, partition, readDurations, weigh } from "../../../../scripts/vitest-duration-shards.mjs";
import { collectRuns, combine, latestAttempts, parseLog, refresh, sequencedPackages, trackedRecordedFiles, uncovered, usesDurationShards } from "../../../../scripts/refresh-test-durations.mjs";
import { PACKAGES_SCRIPT, runVitestStep, shardCounts } from "../../../../.github/scripts/test-suite-matrix.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const SHARD_BUDGET_MINUTES = 10;
const WORKERS = 2;
const SERIAL_PACKAGES = ["impower-dev"];
const VITEST_ARGS = ["vitest", "run", "--minWorkers=1", `--maxWorkers=${WORKERS}`, "--reporter=default"];
const CONFIG_WORKER_LINES = { "impower-dev": ['pool: "forks",', "fileParallelism: false,"], "packages/spark-engine": ['pool: "threads",'] };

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
  assert.equal(weigh(files, known).find((w) => w.item === "new.test.ts").weight, 5, "a file with no recorded duration weighs the median");
  assert.deepEqual(weigh(["x", "y"], {}).map((w) => w.weight), [1, 1], "a package with no recorded durations weighs every file alike");
  assert.throws(() => partition(files, known, 0), /positive integer/);
}

{
  assert.deepEqual(durationShards({}), {}, "without the variable the configs keep vitest's own sequencer");
  assert.deepEqual(durationShards({ [DURATION_SHARDS_ENV]: "0" }), {});
  assert.equal(durationShards({ [DURATION_SHARDS_ENV]: "1" }).sequencer, DurationSequencer, "the Test Suite's variable selects the duration sequencer");
  assert.match(runVitestStep(), new RegExp(`^\\s+${DURATION_SHARDS_ENV}: 1\\s*$`, "m"), "the Run vitest step sets the variable");
}

{
  const pkgRoot = path.join(root, "packages", "sparkdown");
  const durations = readDurations()["packages/sparkdown"];
  const sortedFiles = Object.entries(durations).sort((a, b) => b[1] - a[1]).map(([file]) => file);
  const heavy = sortedFiles[0];
  const light = sortedFiles[sortedFiles.length - 1];
  const spec = (file, project = "") => ({ moduleId: path.join(pkgRoot, file), project: { name: project } });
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

  const shared = [spec(light, "first"), spec(light, "second"), spec(heavy, "first")];
  const sharedShards = [];
  for (let index = 1; index <= 3; index++) sharedShards.push(...(await new DurationSequencer(ctx(index, 3)).shard(shared)));
  assert.equal(sharedShards.length, 3, "a file two projects include runs once for each project across the shards");
  assert.deepEqual(new Set(sharedShards), new Set(shared));
  assert.deepEqual(new Set(await new DurationSequencer(ctx(1, 1)).sort(shared)), new Set(shared), "sort keeps a file two projects include once for each project");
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

  assert.equal(parsed.complete, true, "a log whose file lines match its Test Files total is a complete shard");
  const banner = "\x1b[1m RUN \x1b[22m v2.1.9 /home/runner/work/impower/impower/packages/sparkdown\n";
  assert.equal(parseLog(banner, ["packages/sparkdown"]).complete, false, "a log that stops after its banner is not");
  const cut = log.split("\n").filter((line) => !line.includes("test/b.test.ts")).join("\n");
  assert.equal(parseLog(cut, ["packages/sparkdown"]).complete, false, "nor is one that lists fewer files than its total");
  const footless = log.split("\n").filter((line) => !line.includes("Duration")).join("\n");
  assert.equal(parseLog(footless, ["packages/sparkdown"]).complete, false, "nor is one with every file and its total but no Duration footer");

  const otherPackage = "RUN  v2.1.9 /w/impower-dev\n ✓ test/x.test.ts (1 test) 5ms\n Test Files  1 passed (1)\n   Duration  1.00s (transform 0ms, setup 0ms, collect 0ms, tests 5ms, environment 0ms, prepare 0ms)";
  const logs = { skipped: [], other: [otherPackage], bannerOnly: [banner], partial: [cut], one: [log], two: [log], three: [log] };
  const options = (extra) => ({ packages: ["packages/sparkdown"], readRun: (run) => logs[run], ...extra });
  assert.deepEqual(collectRuns(["skipped", "bannerOnly", "one", "other", "two", "three"], options({ named: false, count: 2 })).used, ["one", "two"],
    "the latest runs are sampled past a successful run whose package jobs were skipped, ran other packages or left only a banner");
  assert.deepEqual(collectRuns(["partial", "one"], options({ named: false, count: 1 })).used, ["one"], "an incomplete shard log does not count");
  assert.throws(() => collectRuns(["partial"], options({ named: true, count: 1 })), /Run partial has no complete vitest log of packages\/sparkdown/, "a named run with only an incomplete log is an error");
  assert.throws(() => collectRuns(["one", "skipped"], options({ named: true, count: 3 })), /Run skipped has no complete vitest log of packages\/sparkdown/, "a named run with no log is an error");
  assert.throws(() => collectRuns(["skipped", "other"], options({ named: false, count: 3 })), /No run among 2/);

  const expected = { "packages/sparkdown": ["test/a.test.ts", "test/b.test.ts", "test/c.test.ts"] };
  const twoFiles = log.replace(" ✓ test/b.test.ts (1 test)\n", "").replace("(3)", "(2)");
  logs.twoFiles = [twoFiles];
  assert.equal(parseLog(twoFiles, ["packages/sparkdown"]).complete, true);
  assert.deepEqual(uncovered(combine(collectRuns(["twoFiles"], options({ named: true, count: 1 })).parsed), expected), ["packages/sparkdown/test/b.test.ts"],
    "a sample that lacks a recorded, still tracked file is reported, and the refresh refuses to write it");
  assert.deepEqual(uncovered(combine(collectRuns(["twoFiles", "one"], options({ named: false, count: 2 })).parsed), expected), [],
    "an older run that predates a file still contributes when another sampled run covers it");
  assert.deepEqual(trackedRecordedFiles({ "packages/sparkdown": { "test/a.test.ts": 1, "test/gone.test.ts": 2 } }, ["packages/sparkdown", "impower-dev"], new Set(["packages/sparkdown/test/a.test.ts"])),
    { "packages/sparkdown": ["test/a.test.ts"], "impower-dev": [] }, "only recorded files git still tracks must reappear");

  assert.deepEqual(latestAttempts(["vitest-0-1", "vitest-0-2", "vitest-3-1", "vitest-luau-corpus-gate-1", "vitest-12-2", "vitest-12-10"]), ["vitest-0-2", "vitest-12-10", "vitest-3-1"],
    "a rerun job contributes only its latest attempt's logs, and other artifacts none");

  const both = ["impower-dev", "packages/sparkdown"];
  logs.devOnly = [otherPackage];
  logs.devAndSparkdown = [otherPackage, log];
  const bothOptions = (extra) => ({ packages: both, readRun: (run) => logs[run], ...extra });
  assert.deepEqual(collectRuns(["devOnly", "devAndSparkdown"], bothOptions({ named: false, count: 1 })).used, ["devAndSparkdown"],
    "a run is sampled only with a complete log of every sequenced package, not of any one");
  assert.throws(() => collectRuns(["devOnly"], bothOptions({ named: true, count: 1 })), /Run devOnly has no complete vitest log of packages\/sparkdown/);
  logs.sparkdownOnly = [log];
  assert.deepEqual(collectRuns(["sparkdownOnly", "devAndSparkdown"], bothOptions({ named: false, count: 1 })).used, ["devAndSparkdown"],
    "each sequenced package's absence passes a run over, whichever package it is");
  assert.throws(() => collectRuns(["sparkdownOnly"], bothOptions({ named: true, count: 1 })), /Run sparkdownOnly has no complete vitest log of impower-dev/);

  const tracked = new Set(["packages/sparkdown/test/a.test.ts", "packages/sparkdown/test/b.test.ts", "packages/sparkdown/test/c.test.ts"]);
  const previous = { "packages/sparkdown": { "test/a.test.ts": 1, "test/b.test.ts": 1, "test/c.test.ts": 1 } };
  const writes = [];
  const refreshOptions = (candidates) => ({ candidates, named: true, count: 1, packages: ["packages/sparkdown"], readRun: (run) => logs[run], previous, tracked, write: (durations) => writes.push(durations) });
  assert.throws(() => refresh(refreshOptions(["twoFiles"])), /lack 1 recorded file\(s\) git still tracks, first packages\/sparkdown\/test\/b.test.ts; the durations file is unchanged/);
  assert.equal(writes.length, 0, "a refresh whose sample lacks a recorded, still tracked file writes nothing");
  refresh(refreshOptions(["one"]));
  assert.deepEqual(writes, [{ "packages/sparkdown": { "test/a.test.ts": 5, "test/b.test.ts": 1, "test/c.test.ts": 2 } }], "a refresh that covers every recorded file writes the new table");
}

{
  const config = (sequence) => `import { durationShards } from "../../scripts/vitest-duration-shards.mjs";\n\nexport default defineConfig({\n  test: {\n${sequence}    include: ["test/**"],\n  },\n});\n`;
  assert.ok(usesDurationShards(config("    sequence: durationShards(),\n")));
  assert.ok(!usesDurationShards(config("")), "an import alone does not make a package sequenced");
  assert.ok(!usesDurationShards(config("    sequence: {},\n")), "another sequence setting does not either");
}

{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "vitest-packages-"));
  try {
    const bin = path.join(scratch, "bin");
    const pkg = path.join(scratch, "pkg");
    const record = path.join(scratch, "args.txt");
    fs.mkdirSync(bin);
    fs.mkdirSync(pkg);
    fs.writeFileSync(path.join(bin, "npx"), `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "$ARGS_RECORD"\necho " Test Files  1 passed (1)"\n`, { mode: 0o755 });
    const bash = process.env.AGENT_TOOLING_BASH || "bash";
    const posix = (p) => (process.platform === "win32" ? execFileSync(bash, ["-c", 'cygpath -u "$1"', "_", p], { encoding: "utf8", windowsHide: true }).trim() : p);
    const received = (shard) => {
      execFileSync(bash, ["-c", `PATH="${posix(bin)}:$PATH" bash "$1" run`, "_", posix(PACKAGES_SCRIPT)], {
        env: { ...process.env, PACKAGES: posix(pkg), SHARD: shard, RUNNER_TEMP: posix(scratch), ARGS_RECORD: posix(record) },
        stdio: "ignore",
        windowsHide: true,
      });
      return fs.readFileSync(record, "utf8").split(/\r?\n/).filter(Boolean);
    };
    for (const shard of ["1/6", "2/6", "5/8"]) {
      assert.deepEqual(received(shard), [...VITEST_ARGS, `--shard=${shard}`],
        `vitest-packages.sh must hand vitest exactly ${[...VITEST_ARGS, `--shard=${shard}`].join(" ")} for SHARD=${shard}, the ${WORKERS} workers the shard budget assumes and the shard the matrix gives; update WORKERS and VITEST_ARGS in this check when the wrapper's vitest arguments change`);
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }

  assert.deepEqual(SERIAL_PACKAGES, Object.keys(CONFIG_WORKER_LINES).filter((pkg) => CONFIG_WORKER_LINES[pkg].includes("fileParallelism: false,")), "SERIAL_PACKAGES names exactly the packages whose worker lines run one file at a time");
  const workerSetting = /fileParallelism|poolOptions|maxThreads|minThreads|maxForks|minForks|singleThread|singleFork|maxWorkers|minWorkers|pool\s*:/;
  const configs = sequencedPackages(root).map((pkg) => {
    const lines = fs.readFileSync(path.join(root, pkg, "vitest.config.ts"), "utf8").split(/\r?\n/).filter((line) => workerSetting.test(line));
    return [pkg, lines.map((line) => line.trim())];
  });
  assert.deepEqual(Object.fromEntries(configs), { ...Object.fromEntries(configs.map(([pkg]) => [pkg, []])), ...CONFIG_WORKER_LINES },
    `the shard budget assumes each sequenced package's worker settings are exactly ${JSON.stringify(CONFIG_WORKER_LINES)}; update CONFIG_WORKER_LINES, SERIAL_PACKAGES and WORKERS in this check when a sequenced vitest.config.ts changes how it schedules files`);
}

{
  const durations = readDurations();
  const packages = sequencedPackages(root);
  assert.deepEqual(packages, ["impower-dev", "packages/spark-engine", "packages/spark-web-player", "packages/sparkdown"], "the four slowest packages' configs set sequence: durationShards()");
  assert.deepEqual(Object.keys(durations).sort(), packages, "scripts/test-durations.json records exactly the packages whose vitest.config.ts sets sequence: durationShards()");

  const counts = shardCounts();
  for (const pkg of packages) {
    const count = counts.get(pkg);
    assert.ok(count, `${pkg} is in the Test Suite matrix`);
    const known = durations[pkg];
    const workers = SERIAL_PACKAGES.includes(pkg) ? 1 : WORKERS;
    const minutes = partition(Object.keys(known), known, count).map((s) => Math.max(s.load / workers, ...s.files.map((file) => known[file])) / 60);
    const heaviest = Math.max(...minutes);
    assert.ok(heaviest <= SHARD_BUDGET_MINUTES,
      `${pkg}'s heaviest of ${count} shards needs ${heaviest.toFixed(1)} minutes of recorded test time on ${workers} worker(s), the larger of its share per worker and its longest file, over the ${SHARD_BUDGET_MINUTES}-minute budget; raise its shard count in test-suite.yml and in test-suite-matrix.test.mjs, or split a file longer than the budget`);
  }
}

console.log("PASS: duration-weighted shards cover every file once per project and keep each sequenced package's recorded shard time within budget");
