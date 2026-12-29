#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MODES, outputMismatch, parseEngineBenchArgs, programMismatch } from "../../../scripts/bench/engine-bench.mjs";
import { buildBeatsFixture, buildChunksFixture, buildPreviewFixture } from "../../../scripts/bench/preview-fixture.mjs";
import { parseShareArgs, profileShares, summarizeShares } from "../../../scripts/bench/profile-shares.mjs";

const HERE = fileURLToPath(new URL("../../../scripts/bench", import.meta.url));
const ROOT = path.join(HERE, "..", "..");
let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL: ${name}`);
    console.log(`  ${String(err.message).split("\n").join("\n  ")}`);
  }
};

await check("arguments: a project needs a line, modes are checked, all means every mode", () => {
  assert.deepEqual(parseEngineBenchArgs(["--fixture"]), { modes: Object.keys(MODES), samples: 12, warmup: 4, fixture: true });
  assert.deepEqual(parseEngineBenchArgs(["--fixture", "--mode", "all"]).modes, Object.keys(MODES));
  assert.deepEqual(parseEngineBenchArgs(["--project", "p", "--line", "3515", "--mode", "program,search", "--samples", "10", "--warmup", "0", "--cpu-prof", "out"]), { modes: ["program", "search"], samples: 10, warmup: 0, project: "p", line: 3515, cpuProf: "out" });
  assert.throws(() => parseEngineBenchArgs(["--project", "p"]), /--project needs --line/);
  assert.throws(() => parseEngineBenchArgs(["--fixture", "--mode", "fast"]), /--mode is any of/);
  assert.deepEqual(parseEngineBenchArgs(["--fixture", "--mode", "snapshots"]).modes, ["snapshots"]);
  for (const mode of ["kinds", "step", "proto", "chunks", "emit", "ready", "images"]) assert.throws(() => parseEngineBenchArgs(["--fixture", "--mode", mode]), /--mode is any of/);
  assert.throws(() => parseEngineBenchArgs(["--fixture", "--project", "p", "--line", "1"]), /exclusive/);
  assert.throws(() => parseEngineBenchArgs([]), /--project <dir> or --fixture/);
});

await check("arguments: --pins and --played name options by line and time offered, and only the search mode reads them", () => {
  const { pins, played } = parseEngineBenchArgs(["--fixture", "--mode", "search", "--pins", "1305", "--played", "1308,1305:2"]);
  assert.deepEqual(pins, [{ line: 1305, offer: 1 }]);
  assert.deepEqual(played, [{ line: 1308, offer: 1 }, { line: 1305, offer: 2 }]);
  for (const text of ["0", "1305:0", "1305:", "a", "1305,"]) assert.throws(() => parseEngineBenchArgs(["--fixture", "--played", text]), /--played is <line>\[:<time offered>\]/);
  assert.throws(() => parseEngineBenchArgs(["--fixture", "--mode", "program", "--played", "1305"]), /read by the search mode alone/);
});

await check("the program engine comparison fails on a different output, or a display beat that ran twice", () => {
  const report = (candidate, outputDigest, steps, instructions, lines = 748) => ({ candidate, outputDigest, steps, instructions, lines });
  assert.equal(programMismatch([report("program-step", "aa", 5985, 5984), report("program-line", "aa", 5985, 5984)]), undefined);
  assert.match(programMismatch([report("program-step", "aa", 5985, 5984), report("program-line", "ab", 5985, 5984)]), /outputs differ: program-step aa, program-line ab/);
  assert.match(programMismatch([report("program-step", "aa", 5992, 5984), report("program-line", "aa", 5985, 5984)]), /program-step took 5992 steps over 5984 instructions/);
  assert.match(programMismatch([report("program-step", "aa", 5985, 5984), report("program-line", "aa", 5986, 5984)]), /program-line took 5986 steps over 5984 instructions/);
});

await check("the output comparison fails on a different output or no output", () => {
  const report = (candidate, outputDigest, lines = 674) => ({ candidate, outputDigest, lines });
  assert.equal(outputMismatch([report("json", "aa"), report("snapshot", "aa")]), undefined);
  assert.match(outputMismatch([report("json", "aa"), report("snapshot", "ab")]), /outputs differ: json aa, snapshot ab/);
  assert.match(outputMismatch([report("json", "aa", 0), report("snapshot", "aa", 0)]), /no lines/);
});

await check("the chunk scene mixes variables, conditionals, diverts between scenes and one choose into its beats, the same on every call", () => {
  const { files, target } = buildChunksFixture();
  const lines = files.get("main.sd").split("\n");
  assert.deepEqual(buildChunksFixture().files.get("main.sd"), files.get("main.sd"));
  const count = (re) => lines.filter((l) => re.test(l)).length;
  assert.equal(count(/^scene /), target.scenes);
  assert.equal(count(/^ *-> (MAIN|PART_[0-9]+)$/), target.scenes - 1);
  assert.equal(count(/^ *choose$/), 1);
  assert.equal(count(/^ *then$/), 1);
  assert.ok(count(/^store /) >= 2);
  assert.ok(count(/^ *& [a-z]+ = /) > 20, "reassignments");
  assert.ok(count(/^ *if .* then$/) > 10, "conditionals");
  assert.ok(count(/^ *else$/) > 5, "else branches");
  assert.ok(count(/[{]trust[}]/) > 5, "interpolated lines");
  assert.ok(lines.length - lines.findIndex((l) => /^ *then$/.test(l)) > 1000, "the then clause holds the rest of its scene");
  assert.equal(count(/^ *(while|for|function) /), 0);
});

await check("the beats scene is one scene of beats with nothing to choose, the same on every call", () => {
  const { files, target } = buildBeatsFixture();
  const lines = files.get("main.sd").split("\n");
  assert.deepEqual(buildBeatsFixture().files.get("main.sd"), files.get("main.sd"));
  assert.ok(target.sceneLines >= 2400, `${target.sceneLines} lines`);
  assert.equal(lines.filter((l) => /^scene /.test(l)).length, 1);
  assert.equal(lines.filter((l) => /^\s*(choose|then|if|while|for)\b/.test(l)).length, 0);
  assert.ok(lines.filter((l) => /^\s+\[\[\w+/.test(l)).length > 300);
  assert.notEqual(lines[target.line - 1].trim(), "");
});

const PROFILE = {
  nodes: [
    { id: 1, callFrame: { functionName: "(root)" }, children: [2, 6, 7] },
    { id: 2, callFrame: { functionName: "run" }, children: [3] },
    { id: 3, callFrame: { functionName: "Step" }, children: [4, 5] },
    { id: 4, callFrame: { functionName: "Resolve" } },
    { id: 5, callFrame: { functionName: "emit" } },
    { id: 6, callFrame: { functionName: "other" } },
    { id: 7, callFrame: { functionName: "(garbage collector)" } },
  ],
  samples: [3, 4, 4, 4, 5, 6, 7, 2],
  timeDeltas: [5, 10, 10, 10, 10, 10, 10, 10],
};

await check("profile shares: only time under the named function counts, and groups take the first match", () => {
  const groups = [
    ["hierarchy", /:Resolve$/],
    ["engine", /:(Step|emit)$/],
  ];
  const result = profileShares(PROFILE, { under: ["Step"], inclusive: ["Resolve", "other"], groups, nameOf: (frame) => `x.ts:${frame.functionName}` });
  assert.equal(result.shareOfProfile, 50 / 70);
  assert.equal(result.collectorShareOfProfile, 10 / 70);
  assert.deepEqual(result.groups, [
    { group: "hierarchy", share: 0.6 },
    { group: "engine", share: 0.4 },
  ]);
  assert.deepEqual(result.inclusive, [
    { function: "Resolve", share: 0.6 },
    { function: "other", share: 0 },
  ]);
  assert.deepEqual(
    result.functions.map((f) => [f.name, f.group]),
    [
      ["x.ts:Resolve", "hierarchy"],
      ["x.ts:Step", "engine"],
      ["x.ts:emit", "engine"],
    ],
  );
  assert.equal(profileShares(PROFILE, { under: ["run"], groups: [], nameOf: (frame) => frame.functionName }).functions[0].group, "(unassigned)");
  assert.deepEqual(parseShareArgs(["a.cpuprofile", "b.cpuprofile", "--under", "Step"]).profiles, ["a.cpuprofile", "b.cpuprofile"]);
  const shares = (hierarchy, engine, collector) => ({ groups: [{ group: "hierarchy", share: hierarchy }, ...(engine == null ? [] : [{ group: "engine", share: engine }])], inclusive: [{ function: "Resolve", share: hierarchy / 2 }], collectorShareOfProfile: collector });
  assert.deepEqual(summarizeShares([shares(0.5, 0.5, 0.04), shares(0.7, 0.3, 0.06), shares(1, undefined, 0.05)]), [
    { label: "hierarchy", min: 0.5, median: 0.7, max: 1 },
    { label: "engine", min: 0, median: 0.3, max: 0.5 },
    { label: "inclusive Resolve", min: 0.25, median: 0.35, max: 0.5 },
    { label: "(garbage collector, share of the whole profile)", min: 0.04, median: 0.05, max: 0.06 },
  ]);
  assert.throws(() => parseShareArgs(["a.cpuprofile"]), /--under/);
  assert.throws(() => parseShareArgs(["--under", "Step"]), /\.cpuprofile/);
});

await check("nothing under scripts/bench reaches for the deleted engine, its compiled JSON or #314's encoding", () => {
  const pattern = [["inkjs", "engine"].join("/"), ["src", "binary"].join("/"), ["program", "compiled"].join("[.]")].join("|");
  const run = spawnSync("git", ["grep", "-n", "-E", pattern, "--", "scripts/bench"], { cwd: ROOT, encoding: "utf8", windowsHide: true });
  assert.ok(run.status === 0 || run.status === 1, run.stderr);
  assert.equal(run.stdout.trim(), "");
});

if (!fs.existsSync(path.join(ROOT, "packages", "sparkdown", "src"))) {
  console.log("SKIP: nothing under packages/*/src imports a prototype (this checkout has no packages)");
} else await check("nothing under packages/*/src imports a prototype or anything else in scripts/bench", () => {
  const run = spawnSync("git", ["grep", "-l", "-E", "scripts/bench|chunkStepper|chunkProgram", "--", "packages/*/src"], { cwd: ROOT, encoding: "utf8", windowsHide: true });
  assert.ok(run.status === 0 || run.status === 1, run.stderr);
  assert.equal(run.stdout.trim(), "");
});

const esbuildInstalled = (() => {
  try {
    createRequire(path.join(ROOT, "package.json")).resolve("esbuild");
    return true;
  } catch {
    return false;
  }
})();
if (!esbuildInstalled) {
  console.log("SKIP: the benchmark's end-to-end run needs the workspace install (esbuild is not resolvable)");
} else {
  await check("the benchmark runs every mode on the fixture, and each mode's candidates agree", () => {
    const run = spawnSync(process.execPath, [path.join(HERE, "engine-bench.mjs"), "--fixture", "--samples", "1", "--warmup", "0"], { encoding: "utf8", timeout: 480_000, windowsHide: true });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /program: the 2 candidates produced identical lines \(\d{3,} lines, \d{3,} display tables\); the program engine ran each of the scene's \d{4,} instructions once \(\d{4,} steps\)/);
    assert.match(run.stdout, /candidate symbol: a ring of [0-9]+ flows spread through a symbol table of [0-9]{3,}, /);
    assert.match(run.stdout, /symbols: in a table of [0-9]{3,} symbols, a divert through the symbol table costs /);
    assert.match(run.stdout, /candidate flat-copy: flow MAIN, [0-9]+ statements in [0-9]+ sequences[^]*insert at the bottom/);
    assert.match(run.stdout, /candidate tree-copy:[^]*replace at the middle/);
    assert.match(run.stdout, /snapshots: the 2 candidates produced identical lines \([0-9]{3,} lines\) through [0-9]{3,} search nodes; a node costs [0-9.]+ microseconds on a snapshot against [0-9.]+ on the JSON round trip/);
    assert.match(run.stdout, /mode search: a full route search from the top of MAIN to main\.sd line [0-9]+ \(address [0-9]+\)/);
    assert.match(run.stdout, /search: a full route search to line [0-9]+ costs [0-9.]+ ms on the program engine \([0-9]{3,} steps\)/);
  });

  await check("the search mode follows the played choice it was given, and reports what the search for it spent", () => {
    const { files } = buildPreviewFixture();
    const optionLine = (text) => files.get("main.sd").split("\n").findIndex((line) => line.includes(text)) + 1;
    const search = (...args) => {
      const run = spawnSync(process.execPath, [path.join(HERE, "engine-bench.mjs"), "--fixture", "--mode", "search", "--samples", "1", "--warmup", "0", ...args], { encoding: "utf8", timeout: 240_000, windowsHide: true });
      return run.stdout + run.stderr;
    };
    assert.match(search("--played", String(optionLine("[Success!]"))), /choices: Success! played; the search for the played choices did not run/);
    assert.match(search("--played", String(optionLine("[Fail...]"))), /choices: Fail\.\.\. played; the search for the played choices took [0-9]{3,} of the story advances/);
    assert.match(search("--played", "1"), /no option of a menu stands on line 1 of main\.sd/);
  });
}

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all engine bench checks passed");
