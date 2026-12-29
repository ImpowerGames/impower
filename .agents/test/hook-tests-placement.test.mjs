import "./scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { relevantFiles } from "../../.github/scripts/changed-paths.mjs";
import { DRIVER_TEST_PREFIXES } from "../scripts/tooling-tiers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "hook-tests.yml"), "utf8").split(/\r?\n/);
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
const trackedSet = new Set(tracked);
const HOOK_ROOTS = [".agents/", ".claude/", ".codex/"];
const PRODUCT_ROOTS = ["scripts/", "test/"];
const DRIVER_SOURCES = [".agents/scripts/", ...DRIVER_TEST_PREFIXES];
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

const FAMILIES = new Map([
  [".github/scripts/**", ".github/scripts/added-check.mjs"],
  [".github/ISSUE_TEMPLATE/**", ".github/ISSUE_TEMPLATE/added_form.yml"],
  ["**/vitest.config.ts", "packages/added-package/vitest.config.ts"],
]);
const shared = new Set();
for (const [job, patterns] of Object.entries(filters)) {
  for (const pattern of patterns) {
    const body = pattern.replace(/^!/, "");
    check(!/^(?:scripts|test)\/\*\*$/.test(body), `${job} names ${pattern}; Hook Tests filters list agent tooling under .agents/ and name each shared file under scripts/ or test/ individually`);
    if (underHook(body)) continue;
    check(!pattern.startsWith("!"), `${job} negates ${pattern} outside .agents/ and the hook folders; name only the files the checks read`);
    if (/[*?+[\]{}]/.test(body)) { check(job === "changes" && FAMILIES.has(body), `${job} entry ${pattern} is a glob outside .agents/ and the hook folders; name each file individually`); continue; }
    check(trackedSet.has(body) || namedByAgentCheck(body), `${job} entry ${pattern} names no tracked file and no agent check watches for it`);
    if (underProduct(body)) shared.add(body);
  }
}

for (const [family, added] of FAMILIES) {
  check(relevantFiles([added], filters.changes).length === 1, `adding ${added} does not start the skills checks; they read every file ${family} matches, so changes lists ${family}`);
  check(listUnder("skills-checks", "sparse-checkout").some((pattern) => checkedOut(pattern, added)),`the skills-checks job would not check out an added ${added}`);
}

const productChange = [
  "docs/engine/vm-surface.md",
  "packages/spark-engine/src/game/core/classes/Game.ts",
  "packages/sparkdown/src/ts-vm/storyVm/StoryVm.ts",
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
const importTargets = (file, text) => [...new Set([...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(["'`])(\.{1,2}\/[^"'`\s$?#]+)\1/g)].map((match) => path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2]))))].filter((target) => trackedSet.has(target));
const rootTargets = (text) => [...new Set([...text.matchAll(/(?<![\w.\-/\\@])(?:scripts|test)\/[\w.\-/]+\w/g)].map((match) => match[0]))].filter((target) => trackedSet.has(target));
const siblingTargets = (file, text) => [...new Set([...text.matchAll(/["'`]([\w.-]+\.\w+)["'`]/g)].map((match) => path.posix.join(path.posix.dirname(file), match[1])))].filter((target) => target !== file && trackedSet.has(target));

const hookCode = tracked.filter((file) => underHook(file) && CODE.test(file) && file !== SELF);
const hookText = new Map(hookCode.map((file) => [file, read(file)]).filter(([, text]) => text !== null));
const tierUses = (sources) => {
  const product = new Map();
  const imported = new Map();
  const data = new Set();
  const seen = new Set(sources);
  const queue = [...sources];
  while (queue.length) {
    const file = queue.shift();
    const text = hookText.has(file) ? hookText.get(file) : read(file);
    if (text === null) continue;
    const relative = relativeTargets(file, text);
    const imports = importTargets(file, text);
    for (const target of [...relative, ...rootTargets(text), ...(underProduct(file) ? siblingTargets(file, text) : [])]) {
      if ((DATA_MENTIONS.get(file) ?? []).includes(target)) { data.add(`${file} ${target}`); continue; }
      if (seen.has(target)) continue;
      if (underProduct(target)) product.set(target, file);
      else if (relative.includes(target) && (underHook(target) || target.startsWith(".github/") || imports.includes(target))) imported.set(target, file);
      else continue;
      seen.add(target);
      if (underProduct(target) || IMPORTING.test(target)) queue.push(target);
    }
  }
  return { product, imported, data };
};
if (hookComplete) {
  const tierSources = {
    changes: ["skills", [...hookText.keys()]],
    "driver-changes": ["driver", [...hookText.keys()].filter((file) => DRIVER_SOURCES.some((prefix) => file.startsWith(prefix)))],
  };
  for (const [job, [tier, sources]] of Object.entries(tierSources)) {
    const uses = tierUses(sources);
    const listed = new Set(filters[job].filter(underProduct));
    for (const [target, by] of uses.product) check(listed.has(target), `${by} uses ${target}, but ${job} does not name it, so a change to it does not start the ${tier} checks; move agent-only tooling under .agents/ or name the shared file in ${job}`);
    for (const file of listed) check(uses.product.has(file), `${job} names ${file}, but no ${tier} check uses it; a product file joins a filter only when a check behind it reads the file`);
    for (const [target, by] of uses.imported) if (!negated(job).has(target)) check(starts(job, target), `${by} imports ${target}, so a change to it must start the ${tier} checks`);
    if (job === "changes") for (const [file, targets] of DATA_MENTIONS) for (const target of targets) check(uses.data.has(`${file} ${target}`), `${file} no longer names ${target}; drop it from the data mentions`);
  }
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

const AGENT_CI = new Set([".github/workflows/hook-tests.yml", ".github/workflows/agent-notification-tests.yml"]);
const agentSide = (file) => underHook(file) || file === "AGENTS.md" || file === "CLAUDE.md" || AGENT_CI.has(file);
const OPAQUE = /(?:^|\/)package-lock\.json$|\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|otf|zip|wasm|mp3|ogg|wav|mp4|webm|pdf|snap)$/i;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let placed = 0;
if (tracked.every((file) => fs.existsSync(path.join(root, file)))) {
  const pending = new Map(tracked.filter((file) => underProduct(file) && !shared.has(file) && !OPAQUE.test(file)).map((file) => {
    const base = path.posix.basename(file);
    return [file, {
      base,
      stem: new RegExp(`[/"'\`]${escape(base.replace(/\.[^.]+$/, ""))}["'\`]`),
      rooted: new RegExp(`(?:^|[^\\w.\\-/\\\\@])(?:\\./)?${escape(file)}(?![\\w\\-/])`),
      agent: null,
      product: false,
    }];
  }));
  const resolvedSpecifiers = (file, text) => {
    const out = new Set();
    for (const match of text.matchAll(/(["'`])(\.{1,2}\/[^"'`\s$?#]+)\1/g)) out.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2])));
    return out;
  };
  for (const file of tracked) {
    if (OPAQUE.test(file)) continue;
    const text = read(file);
    if (text === null || text.length > 4e6) continue;
    const side = agentSide(file);
    let specifiers = null;
    for (const [candidate, state] of pending) {
      if (candidate === file || state.product || (side && state.agent)) continue;
      if (!text.includes(state.base) && !state.stem.test(text)) continue;
      specifiers ??= resolvedSpecifiers(file, text);
      if (!(state.rooted.test(text) || specifiers.has(candidate) || specifiers.has(candidate.replace(/\.[^./]+$/, "")) || path.posix.dirname(file) === path.posix.dirname(candidate))) continue;
      if (side) state.agent = file;
      else state.product = true;
    }
  }
  for (const [candidate, state] of pending) check(!state.agent || state.product, `${candidate} is agent-only: ${state.agent} names it and no product file does, so it belongs under .agents/`);
  placed = pending.size;
} else console.log("SKIP: this checkout does not hold every tracked file, so the Typecheck script-tests job's full checkout checks that no agent-only script sits under scripts/ or test/");

if (failures.length) {
  for (const failure of failures) console.log(`FAIL: ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`PASS: Hook Tests filters name ${shared.size} shared files individually, each checked out where its jobs run, and no scripts/** or test/**`);
  if (hookComplete) console.log(`PASS: each filter names exactly the scripts/ and test/ files its own tier of ${hookText.size} agent tooling files uses, and every file a check imports starts that check's jobs`);
  console.log(`PASS: ${readProduct} product files import no agent tooling`);
  if (placed) console.log(`PASS: none of the ${placed} unshared files under scripts/ and test/ is named only by agent tooling`);
  console.log(`PASS: ${toolingFiles.length} files under .agents/scripts/ and .agents/test/ start their Hook Tests jobs; a packages/, docs/ and scripts/bench/ change starts none`);
}
