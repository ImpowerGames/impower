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
const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };

const filter = (job) => {
  const at = workflow.indexOf(`  ${job}:`);
  assert.ok(at >= 0, `hook-tests.yml has a ${job} job`);
  let end = workflow.findIndex((line, i) => i > at && /^ {2}[\w-]+:\s*$/.test(line));
  if (end < 0) end = workflow.length;
  const start = workflow.findIndex((line, i) => i > at && i < end && line.trim() === "patterns: |");
  assert.ok(start > at, `the ${job} job lists its path patterns`);
  const patterns = [];
  for (let i = start + 1; i < end && /^ {8}\S/.test(workflow[i]); i++) patterns.push(workflow[i].trim());
  assert.ok(patterns.length, `the ${job} job has path patterns`);
  return patterns;
};
const filters = { changes: filter("changes"), "driver-changes": filter("driver-changes") };

const shared = new Set();
for (const [job, patterns] of Object.entries(filters)) {
  for (const pattern of patterns) {
    const body = pattern.replace(/^!/, "");
    check(!/^(?:scripts|test)\/\*\*$/.test(body), `${job} names ${pattern}; Hook Tests filters list agent tooling under .agents/ and name each shared file under scripts/ or test/ individually`);
    if (HOOK_ROOTS.some((prefix) => body.startsWith(prefix))) continue;
    check(!pattern.startsWith("!"), `${job} negates ${pattern} outside .agents/ and the hook folders; name only the shared files the checks read`);
    if (/[*?+[\]{}]/.test(body)) { check(false, `${job} entry ${pattern} is a glob outside .agents/ and the hook folders; name each shared file individually`); continue; }
    check(trackedSet.has(body), `${job} entry ${pattern} names no tracked file`);
    if (PRODUCT_ROOTS.some((prefix) => body.startsWith(prefix))) shared.add(body);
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
check(toolingFiles.some((file) => file === ".agents/scripts/check-agent-tooling.mjs"), "the agent tooling check runner lives at .agents/scripts/check-agent-tooling.mjs");
const DRIVER_TESTS = [".agents/test/scripts/", ".agents/test/skills/clean-worktrees/", ".agents/test/skills/drive-vscode-web/", ".agents/test/skills/drive-web-editor/"];
const negated = (job) => new Set(filters[job].filter((pattern) => pattern.startsWith("!")).map((pattern) => pattern.slice(1)));
for (const file of toolingFiles) {
  if (!negated("changes").has(file)) check(relevantFiles([file], filters.changes).length === 1, `a change to ${file} does not start the skills checks`);
  if ((file.startsWith(".agents/scripts/") || DRIVER_TESTS.some((prefix) => file.startsWith(prefix))) && !negated("driver-changes").has(file)) check(relevantFiles([file], filters["driver-changes"]).length === 1, `a change to ${file} does not start the driver checks`);
}
for (const file of shared) check(relevantFiles([file], filters["driver-changes"]).length === 1 || relevantFiles([file], filters.changes).length === 1, `shared file ${file} starts no Hook Tests job`);

const CODE = /\.(?:mjs|cjs|js|ts|mts|json|sh|ps1|py|cs|ya?ml|toml|txt)$/;
const read = (file) => { try { return fs.readFileSync(path.join(root, file), "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; } };
const relativeTargets = (file, text) => {
  const out = new Set();
  for (const match of text.matchAll(/(["'`])(\.{1,2}\/[^"'`\s$?#]+)\1/g)) out.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2])));
  return out;
};
const rootTargets = (text) => {
  const out = new Set();
  for (const match of text.matchAll(/(?<![\w.\-/\\@])(?:scripts|test)\/[\w.\-/]+[\w]/g)) out.add(match[0]);
  return out;
};
const underProduct = (target) => PRODUCT_ROOTS.some((prefix) => target.startsWith(prefix)) && trackedSet.has(target);
let readHook = 0;
for (const file of tracked) {
  if (!HOOK_ROOTS.some((prefix) => file.startsWith(prefix)) || !CODE.test(file)) continue;
  const text = read(file);
  if (text === null) continue;
  readHook++;
  for (const target of [...relativeTargets(file, text), ...(file.startsWith(".agents/test/") ? [] : rootTargets(text))]) {
    if (underProduct(target)) check(shared.has(target), `${file} uses ${target}, which is neither under .agents/ nor a shared file the Hook Tests filters name; move agent-only tooling under .agents/ or name the shared file`);
  }
}
check(readHook > 0, "no agent tooling file was readable");
let readProduct = 0, absentProduct = 0;
for (const file of tracked) {
  if (!PRODUCT_ROOTS.some((prefix) => file.startsWith(prefix)) || shared.has(file) || !/\.(?:mjs|cjs|js|ts|mts|sh|ps1|py)$/.test(file)) continue;
  const text = read(file);
  if (text === null) { absentProduct++; continue; }
  readProduct++;
  for (const target of relativeTargets(file, text)) {
    check(!HOOK_ROOTS.some((prefix) => target.startsWith(prefix)), `${file} imports agent tooling ${target}; an agent-only file belongs under .agents/, a shared one is named in the Hook Tests filters`);
  }
}
if (absentProduct) console.log(`SKIP: ${absentProduct} product files under scripts/ and test/ are outside this checkout`);

if (failures.length) {
  for (const failure of failures) console.log(`FAIL: ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`PASS: Hook Tests filters name ${shared.size} shared files individually and no scripts/** or test/**`);
  console.log(`PASS: ${readHook} agent tooling files use only shared files outside .agents/; ${readProduct} product files import no agent tooling`);
  console.log(`PASS: ${toolingFiles.length} files under .agents/scripts/ and .agents/test/ start their Hook Tests jobs; a packages/, docs/ and scripts/bench/ change starts none`);
}
