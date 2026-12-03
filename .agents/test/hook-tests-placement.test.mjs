import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { relevantFiles } from "../../.github/scripts/changed-paths.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "hook-tests.yml"), "utf8").split(/\r?\n/);
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
const trackedSet = new Set(tracked);
const HOOK_ROOTS = [".agents/", ".claude/", ".codex/"];
const PRODUCT_ROOTS = ["scripts/", "test/"];
const DRIVER_SOURCES = [".agents/scripts/", ".agents/test/scripts/", ".agents/test/skills/clean-worktrees/", ".agents/test/skills/drive-vscode-web/", ".agents/test/skills/drive-web-editor/"];
const SELF = ".agents/test/hook-tests-placement.test.mjs";
const DATA_MENTIONS = new Map([
  [".agents/test/hooks/policy.test.mjs", ["scripts/check-node-names.mjs"]],
  [".agents/test/scripts/check-agent-tooling.test.mjs", ["test/scripts/check-listrow-overflow.test.mjs", "test/scripts/check-lowerer-conventions.test.mjs", "test/scripts/check-node-names.test.mjs"]],
  [".agents/test/scripts/reviewer-execution.test.mjs", ["scripts/bench/engine-bench.mjs", "scripts/bench/preview-bench.mjs"]],
  [".agents/test/scripts/windows-hide.test.mjs", ["test/scripts/esbuild-watch.test.mjs"]],
]);
const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };
const underHook = (file) => HOOK_ROOTS.some((prefix) => file.startsWith(prefix));
const underProduct = (file) => PRODUCT_ROOTS.some((prefix) => file.startsWith(prefix));

const jobBlock = (job) => {
  const at = workflow.indexOf(`  ${job}:`);
  assert.ok(at >= 0, `hook-tests.yml has a ${job} job`);
  let end = workflow.findIndex((line, i) => i > at && /^ {2}[\w-]+:\s*$/.test(line));
  if (end < 0) end = workflow.length;
  return [at, end];
};
const listUnder = (job, key) => {
  const [at, end] = jobBlock(job);
  const start = workflow.findIndex((line, i) => i > at && i < end && line.trim() === `${key}: |`);
  assert.ok(start > at, `the ${job} job has ${key}`);
  const indent = workflow[start + 1].match(/^ */)[0].length;
  const entries = [];
  for (let i = start + 1; i < end && workflow[i].match(/^ */)[0].length === indent && workflow[i].trim(); i++) entries.push(workflow[i].trim());
  assert.ok(entries.length, `the ${job} job lists ${key}`);
  return entries;
};
const filters = { changes: listUnder("changes", "patterns"), "driver-changes": listUnder("driver-changes", "patterns") };
const checkouts = { changes: ["skills-checks"], "driver-changes": ["driver-checks", "vitest-api-integration"] };
const checkedOut = (pattern, file) => {
  if (!pattern.startsWith("/")) return file === pattern || file.endsWith(`/${pattern}`);
  return pattern.endsWith("/") ? file.startsWith(pattern.slice(1)) : file === pattern.slice(1);
};

const read = (file) => { try { return fs.readFileSync(path.join(root, file), "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; } };
const agentTests = tracked.filter((file) => file.startsWith(".agents/test/"));
const hookComplete = tracked.filter(underHook).every((file) => fs.existsSync(path.join(root, file)));
const agentTestText = agentTests.filter((test) => test !== SELF).map(read).filter((text) => text !== null);
const namedByAgentCheck = (file) => !hookComplete || agentTestText.some((text) => text.includes(file));

const shared = new Set();
for (const [job, patterns] of Object.entries(filters)) {
  for (const pattern of patterns) {
    const body = pattern.replace(/^!/, "");
    check(!/^(?:scripts|test)\/\*\*$/.test(body), `${job} names ${pattern}; Hook Tests filters list agent tooling under .agents/ and name each shared file under scripts/ or test/ individually`);
    if (underHook(body)) continue;
    check(!pattern.startsWith("!"), `${job} negates ${pattern} outside .agents/ and the hook folders; name only the files the checks read`);
    if (/[*?+[\]{}]/.test(body)) { check(false, `${job} entry ${pattern} is a glob outside .agents/ and the hook folders; name each file individually`); continue; }
    check(trackedSet.has(body) || namedByAgentCheck(body), `${job} entry ${pattern} names no tracked file and no agent check watches for it`);
    if (underProduct(body)) shared.add(body);
  }
}

const FAMILIES = [[".github/scripts/", (file) => file.startsWith(".github/scripts/")], [".github/ISSUE_TEMPLATE/", (file) => file.startsWith(".github/ISSUE_TEMPLATE/")], ["vitest.config.ts", (file) => path.posix.basename(file) === "vitest.config.ts"]];
for (const [family, member] of FAMILIES) {
  for (const file of tracked.filter(member)) check(filters.changes.includes(file), `changes does not name ${file}; the skills checks read every ${family} file, so name each one`);
}

const productChange = [
  "docs/engine/vm-surface.md",
  "packages/spark-engine/src/game/core/classes/Game.ts",
  "packages/sparkdown/src/program/storyVm/StoryVm.ts",
  "packages/spark-web-player/src/main/workers/searchRouteTo.ts",
  "scripts/bench/routeSearchBench.ts",
  ...tracked.filter((file) => (file.startsWith("scripts/bench/") || file.startsWith("docs/") || file.startsWith("test/scripts/bench/")) && !shared.has(file)),
];
for (const [job, patterns] of Object.entries(filters)) {
  const hit = relevantFiles(productChange, patterns);
  check(hit.length === 0, `a change to only packages/, docs/ and scripts/bench/ starts the jobs behind ${job}: ${hit.slice(0, 5).join(", ")}`);
}

const toolingFiles = tracked.filter((file) => file.startsWith(".agents/scripts/") || file.startsWith(".agents/test/"));
check(toolingFiles.includes(".agents/scripts/check-agent-tooling.mjs"), "the agent tooling check runner lives at .agents/scripts/check-agent-tooling.mjs");
const negated = (job) => new Set(filters[job].filter((pattern) => pattern.startsWith("!")).map((pattern) => pattern.slice(1)));
const starts = (job, file) => relevantFiles([file], filters[job]).length === 1;
for (const file of toolingFiles) {
  if (!negated("changes").has(file)) check(starts("changes", file), `a change to ${file} does not start the skills checks`);
  if (DRIVER_SOURCES.some((prefix) => file.startsWith(prefix)) && !negated("driver-changes").has(file)) check(starts("driver-changes", file), `a change to ${file} does not start the driver checks`);
}

for (const [job, jobs] of Object.entries(checkouts)) {
  for (const file of filters[job].filter(underProduct)) {
    for (const checkoutJob of jobs) check(listUnder(checkoutJob, "sparse-checkout").some((pattern) => checkedOut(pattern, file)), `${job} names ${file}, but the ${checkoutJob} job does not check it out`);
  }
}

const CODE = /\.(?:mjs|cjs|js|ts|mts|json|sh|ps1|py|cs|ya?ml|toml|txt)$/;
const IMPORTING = /\.(?:mjs|cjs|js|ts|mts|sh|ps1|py|cs)$/;
const relativeTargets = (file, text) => {
  const out = new Set();
  for (const match of text.matchAll(/(["'`])(\.{1,2}\/[^"'`\s$?#]+)\1/g)) out.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2])));
  return [...out].filter((target) => trackedSet.has(target));
};
const rootTargets = (text) => [...new Set([...text.matchAll(/(?<![\w.\-/\\@])(?:scripts|test)\/[\w.\-/]+\w/g)].map((match) => match[0]))].filter((target) => trackedSet.has(target));
const siblingTargets = (file, text) => [...new Set([...text.matchAll(/["'`]([\w.-]+\.\w+)["'`]/g)].map((match) => path.posix.join(path.posix.dirname(file), match[1])))].filter((target) => target !== file && trackedSet.has(target));

const hookCode = tracked.filter((file) => underHook(file) && CODE.test(file) && file !== SELF);
const hookText = new Map(hookCode.map((file) => [file, read(file)]).filter(([, text]) => text !== null));
const usedData = new Set();
const needed = new Map();
const queue = [];
for (const [file, text] of hookText) {
  for (const target of [...relativeTargets(file, text), ...rootTargets(text)]) {
    if (!underProduct(target)) continue;
    if ((DATA_MENTIONS.get(file) ?? []).includes(target)) { usedData.add(`${file} ${target}`); continue; }
    if (!needed.has(target)) { needed.set(target, file); queue.push(target); }
  }
}
while (queue.length) {
  const file = queue.shift();
  const text = read(file);
  if (text === null) continue;
  for (const target of [...relativeTargets(file, text), ...rootTargets(text), ...siblingTargets(file, text)]) {
    if (underProduct(target) && !needed.has(target)) { needed.set(target, file); queue.push(target); }
  }
}
if (hookComplete) {
  for (const [target, by] of needed) check(shared.has(target), `${by} uses ${target}, which is neither under .agents/ nor a shared file the Hook Tests filters name; move agent-only tooling under .agents/ or name the shared file`);
  for (const file of shared) check(needed.has(file), `the Hook Tests filters name ${file}, but no agent tooling uses it; a product file joins the filters only when a check reads it`);
  for (const [file, targets] of DATA_MENTIONS) for (const target of targets) check(usedData.has(`${file} ${target}`), `${file} no longer names ${target}; drop it from the data mentions`);

  const driverQueue = [...hookText.keys()].filter((file) => DRIVER_SOURCES.some((prefix) => file.startsWith(prefix)) && IMPORTING.test(file));
  const reached = new Map(driverQueue.map((file) => [file, null]));
  while (driverQueue.length) {
    const file = driverQueue.shift();
    const text = hookText.get(file) ?? read(file);
    if (text === null) continue;
    for (const target of relativeTargets(file, text)) {
      if (reached.has(target) || !(underHook(target) || target.startsWith(".github/") || shared.has(target))) continue;
      reached.set(target, file);
      if (IMPORTING.test(target)) driverQueue.push(target);
    }
  }
  for (const [target, by] of reached) if (by && !negated("driver-changes").has(target)) check(starts("driver-changes", target), `${by} imports ${target}, so a change to it must start the driver checks`);
} else console.log("SKIP: agent tooling is outside this checkout, so its uses of scripts/ and test/ are checked where Hook Tests runs");

let readProduct = 0, absentProduct = 0;
for (const file of tracked) {
  if (!underProduct(file) || shared.has(file) || !IMPORTING.test(file)) continue;
  const text = read(file);
  if (text === null) { absentProduct++; continue; }
  readProduct++;
  for (const target of relativeTargets(file, text)) check(!underHook(target), `${file} imports agent tooling ${target}; product code under scripts/ and test/ that the Hook Tests filters do not name does not depend on .agents/, .claude/ or .codex/`);
}
if (absentProduct) console.log(`SKIP: ${absentProduct} product files under scripts/ and test/ are outside this checkout, so the Typecheck script-tests job checks their imports`);
check(hookComplete || readProduct > 0, "neither agent tooling nor product scripts are in this checkout");

if (failures.length) {
  for (const failure of failures) console.log(`FAIL: ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`PASS: Hook Tests filters name ${shared.size} shared files individually, each checked out where its jobs run, and no scripts/** or test/**`);
  if (hookComplete) console.log(`PASS: the ${shared.size} shared files are exactly the product files ${hookText.size} agent tooling files use, and every file a driver check imports starts the driver checks`);
  console.log(`PASS: ${readProduct} product files import no agent tooling`);
  console.log(`PASS: ${toolingFiles.length} files under .agents/scripts/ and .agents/test/ start their Hook Tests jobs; a packages/, docs/ and scripts/bench/ change starts none`);
}
