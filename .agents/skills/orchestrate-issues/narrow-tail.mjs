import { execFileSync } from "node:child_process";
import { patternToRegExp } from "../../../.github/scripts/changed-paths.mjs";

export const SUITE_WORKFLOW = "Test Suite";
export const SUITE_GATE = "test-suite";
export const SUITE_FILE = ".github/workflows/test-suite.yml";
const TEST_NAME = /\.(test|spec)\.[cm]?[jt]sx?$/;
const TEST_DIR = /(^|\/)(test|tests|__tests__)\//;

const PASSED = new Set(["SUCCESS", "NEUTRAL"]);
const PENDING = new Set(["", "PENDING", "QUEUED", "IN_PROGRESS", "EXPECTED", "WAITING", "REQUESTED"]);
export const resultOf = (state) => { const s = String(state ?? "").toUpperCase(); return PASSED.has(s) ? "passed" : s === "SKIPPED" ? "skipped" : PENDING.has(s) ? "pending" : "failed"; };
const label = (c) => (c.workflow ? `${c.workflow} / ${c.name}` : c.name);
const within = (file, dir) => dir === "" || file === dir || file.startsWith(`${dir}/`);
const stripExt = (file) => file.replace(/\.[^./]+$/, "");
const firstLine = (error) => String(error.stderr || error.message).trim().split("\n")[0];
const posix = (p) => p.split("/").reduce((out, part) => (part === ".." ? out.slice(0, -1) : part === "." || part === "" ? out : [...out, part]), []).join("/");

export function treeReader(checkout) {
  const git = (...args) => execFileSync("git", args, { cwd: checkout, encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  return {
    changedFiles: (from, to) => git("diff", "--name-only", "-z", "--no-renames", from, to).split("\0").filter(Boolean),
    show: (rev, file) => { try { return git("show", `${rev}:${file}`); } catch { return null; } },
    dirs: (rev, dir) => git("ls-tree", "-d", "--name-only", rev, `${dir}/`).split("\n").filter(Boolean),
    files: (rev) => git("ls-tree", "-r", "--name-only", "-z", rev).split("\0").filter(Boolean),
    relativeStrings: (rev, dirs) => {
      let out;
      try { out = git("grep", "-I", "-o", "-E", "['\"`]\\.\\.?[/\\\\][^'\"`[:space:]]*['\"`]", rev, "--", ...dirs); } catch (error) { if (error.status === 1) return []; throw error; }
      return out.split("\n").filter(Boolean).map((line) => { const rest = line.slice(rev.length + 1), at = rest.indexOf(":"); return { file: rest.slice(0, at), spec: rest.slice(at + 2, -1) }; });
    },
  };
}

const resolveSpec = (file, spec) => posix(`${file.split("/").slice(0, -1).join("/")}/${spec.replace(/\\+/g, "/").replace(/[?#].*$/, "")}`);
const GLOB = /[*{[]/;
const expand = (pattern) => { const m = /\{([^{}]*)\}/.exec(pattern); return m ? m[1].split(",").flatMap((alt) => expand(pattern.slice(0, m.index) + alt + pattern.slice(m.index + m[0].length))) : [pattern]; };
const globs = new Map();
const globMatch = (pattern, file) => { if (!globs.has(pattern)) globs.set(pattern, expand(pattern).map(patternToRegExp)); return globs.get(pattern).some((r) => r.test(file)); };
const covers = (reference, file) => (GLOB.test(reference) ? globMatch(reference, file) : reference === file || reference === stripExt(file));

export function matrixJobs(workflow) {
  const lines = String(workflow).split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s+include:\s*$/.test(line));
  const jobs = [];
  if (start < 0) return jobs;
  for (const line of lines.slice(start + 1)) {
    const item = /^\s+-\s+\{\s*package:\s*(\S+),\s*shard:\s*(\d+),\s*shards:\s*(\d+)\s*\}\s*$/.exec(line);
    if (item) jobs.push({ package: item[1], shard: Number(item[2]), shards: Number(item[3]) });
    else if (!/^\s*#/.test(line)) break;
  }
  return jobs;
}

export function workspaceGraph(tree, rev, extraPaths = []) {
  const root = JSON.parse(tree.show(rev, "package.json") ?? "{}");
  const patterns = Array.isArray(root.workspaces) ? root.workspaces : root.workspaces?.packages ?? [];
  const excluded = new Set(patterns.filter((p) => p.startsWith("!")).map((p) => p.slice(1)));
  const dirs = new Set();
  for (const p of patterns.filter((x) => !x.startsWith("!"))) {
    if (p.endsWith("/*")) for (const d of tree.dirs(rev, p.slice(0, -2))) dirs.add(d);
    else dirs.add(p);
  }
  const workspaces = [];
  for (const dir of [...dirs].filter((d) => !excluded.has(d)).sort()) {
    const text = tree.show(rev, `${dir}/package.json`);
    if (text === null) continue;
    const pkg = JSON.parse(text);
    workspaces.push({ dir, name: pkg.name ?? null, deps: [...new Set(["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((k) => Object.keys(pkg[k] ?? {})))] });
  }
  const owner = (file) => workspaces.filter((w) => within(file, w.dir)).sort((a, b) => b.dir.length - a.dir.length)[0]?.dir ?? null;
  const edges = new Set(), testReads = new Set(), referenced = new Set(), dirRefs = new Set();
  const looksTest = (file) => TEST_NAME.test(file) && TEST_DIR.test(file);
  const byName = new Map(workspaces.filter((w) => w.name).map((w) => [w.name, w.dir]));
  for (const w of workspaces) for (const d of w.deps) if (byName.has(d) && byName.get(d) !== w.dir) edges.add(`${byName.get(d)}\n${w.dir}`);
  const files = new Set([...tree.files(rev), ...extraPaths]), folders = new Set([""]), byStem = new Map();
  for (const f of files) {
    const parts = f.split("/");
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
    for (const key of new Set([f, stripExt(f)])) (byStem.get(key) ?? byStem.set(key, []).get(key)).push(f);
  }
  const named = (target) => (GLOB.test(target) ? [...files].filter((f) => covers(target, f)) : byStem.get(target) ?? []);
  const refs = [], refsOf = new Map();
  for (const { file, spec } of tree.relativeStrings(rev, workspaces.map((w) => w.dir))) {
    const target = resolveSpec(file, spec), from = owner(file);
    if (!from) continue;
    const ref = { file, from, target, dir: !GLOB.test(target) && !files.has(target) && folders.has(target) };
    ref.names = ref.dir ? [] : named(target);
    refs.push(ref);
    (refsOf.get(file) ?? refsOf.set(file, []).get(file)).push(ref);
  }
  const closure = (seeds) => {
    const seen = new Set(), queue = [...seeds];
    while (queue.length) {
      const f = queue.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      for (const r of refsOf.get(f) ?? []) queue.push(...r.names);
    }
    return seen;
  };
  const runtime = closure([...files].filter((f) => /(^|\/)src\//.test(f) && !looksTest(f)));
  for (const r of refs) {
    const run = runtime.has(r.file), reads = run ? edges : testReads;
    if (r.dir) {
      for (const w of workspaces) if (w.dir !== r.from && (within(w.dir, r.target) || within(r.target, w.dir))) reads.add(`${w.dir}\n${r.from}`);
      dirRefs.add(`${r.target}\n${r.from}\n${run ? "source" : "test"}`);
      continue;
    }
    for (const to of new Set([...r.names, ...(GLOB.test(r.target) ? [] : [r.target])].map(owner).filter(Boolean))) if (to !== r.from) reads.add(`${to}\n${r.from}`);
  }
  const seeds = refs.filter((r) => !r.dir && (!looksTest(r.file) || r.names.some((n) => owner(n) !== r.from))).flatMap((r) => r.names);
  for (const f of closure(seeds)) referenced.add(f);
  const suite = tree.show(rev, SUITE_FILE) ?? "";
  const jobNames = matrixJobs(suite).map((j) => (j.shards > 1 ? `${j.package} (${j.shard}/${j.shards})` : j.package));
  const jobs = [...new Set(jobNames.map((n) => n.replace(/ \(\d+\/\d+\)$/, "")))].sort();
  return { workspaces: workspaces.map((w) => w.dir), edges: [...edges].map((e) => e.split("\n")).sort(), testReads: [...testReads].filter((e) => !edges.has(e)).map((e) => e.split("\n")).sort(), referenced: [...referenced].sort(), dirRefs: [...dirRefs].map((e) => e.split("\n")).sort(), jobs, jobNames: [...new Set(jobNames)].sort() };
}

const isTestFile = (file, graph) => TEST_NAME.test(file) && TEST_DIR.test(file) && !(graph.referenced ?? []).includes(file);

export function affectedPackages(files, graph) {
  const enclosing = (file) => graph.workspaces.filter((d) => within(file, d));
  const dependents = new Map();
  for (const [to, from] of graph.edges) (dependents.get(to) ?? dependents.set(to, new Set()).get(to)).add(from);
  const outside = [], untested = [], affected = new Set(), sources = new Set(), readBySource = new Set();
  for (const file of files) {
    const dirs = enclosing(file);
    if (!dirs.length) { outside.push(file); continue; }
    if (!dirs.some((d) => graph.jobs.includes(d))) untested.push(file);
    const test = isTestFile(file, graph);
    for (const d of dirs) { affected.add(d); if (!test) sources.add(d); }
    if (test) for (const [dir, reader, kind] of graph.dirRefs ?? []) if (within(file, dir)) for (const d of enclosing(reader)) { affected.add(d); if (kind === "source") { sources.add(d); readBySource.add(file); } }
  }
  const parents = (d) => graph.workspaces.filter((w) => w !== d && within(d, w));
  const queue = [...sources], seen = new Set(sources);
  while (queue.length) { const at = queue.shift(); for (const next of [...(dependents.get(at) ?? []), ...parents(at)]) if (!seen.has(next)) { seen.add(next); affected.add(next); queue.push(next); } }
  for (const [read, reader] of graph.testReads ?? []) if (seen.has(read)) for (const d of enclosing(reader)) affected.add(d);
  const reasons = [
    ...(files.length ? [] : ["the tail changes no file"]),
    ...(outside.length ? [`the tail changes ${outside.join(", ")}, outside every workspace package`] : []),
    ...(untested.length ? [`the tail changes ${untested.join(", ")}, in no package the ${SUITE_WORKFLOW} workflow tests`] : []),
  ];
  return {
    narrow: reasons.length === 0, reasons,
    testOnly: files.length > 0 && files.every((f) => isTestFile(f, graph) && !readBySource.has(f)),
    packages: [...affected].filter((d) => graph.jobs.includes(d)).sort(),
  };
}

export const jobPackage = (name, jobs) => { const base = String(name).replace(/ \(\d+\/\d+\)$/, ""); return jobs.includes(base) ? base : null; };

export function latestChecks(checks) {
  const when = (c) => Date.parse(c.startedAt ?? c.completedAt ?? "") || 0;
  const latest = new Map();
  for (const c of checks) {
    const key = JSON.stringify([c.workflow ?? "", c.name]), seen = latest.get(key);
    if (!seen || when(c) >= when(seen)) latest.set(key, c);
  }
  return [...latest.values()];
}

export function requiredGaps(checks, required) {
  const latest = latestChecks(checks);
  return required.flatMap((name) => {
    const rows = latest.filter((c) => c.name === name);
    if (!rows.length) return [`required check ${name} has not run on the head`];
    return rows.filter((c) => resultOf(c.state) !== "passed").map((c) => `required check ${label(c)} is ${resultOf(c.state)} on the head`);
  });
}

export function narrowCi({ checks, required = [], narrow }) {
  const refuse = (reasons) => ({ applies: false, reasons, tolerated: [], waived: [] });
  if (!narrow) return refuse(["no accepted unreviewed tail was read for the head"]);
  if (narrow.error) return refuse([narrow.error]);
  const { affected, graph, basis } = narrow;
  if (!affected.narrow) return refuse(affected.reasons);
  if (typeof basis === "string") return refuse([basis]);
  if (typeof narrow.required === "string") return refuse([narrow.required]);
  const needed = new Set([...required, ...(narrow.required ?? [])]);
  const head = latestChecks(checks).map((c) => ({ ...c, result: resultOf(c.state) }));
  const suite = head.filter((c) => c.workflow === SUITE_WORKFLOW), reasons = [], waived = [];
  const basisPassed = new Set(basis.jobs.filter((j) => resultOf(j.conclusion) === "passed").map((j) => j.name));
  const expected = new Set(graph.jobNames);
  for (const name of graph.jobNames) {
    const p = jobPackage(name, graph.jobs), c = suite.find((x) => x.name === name);
    if (affected.packages.includes(p)) {
      if (!c) reasons.push(`affected package job ${name} has not run on the head`);
      else if (c.result !== "passed") reasons.push(`affected package job ${label(c)} is ${c.result} on the head`);
      continue;
    }
    if (c?.result === "passed") continue;
    if (c?.result === "skipped") { reasons.push(`unaffected package job ${label(c)} was skipped on the head; only a pending or absent job may rely on the basis run`); continue; }
    if (c?.result === "failed") { reasons.push(`${label(c)} ${c.state} on the head`); continue; }
    if (needed.has(name)) { reasons.push(`${name} is required by branch protection and has not passed on the head`); continue; }
    if (!basisPassed.has(name)) { reasons.push(`unaffected package job ${name} has not passed on the head or in ${SUITE_WORKFLOW} run ${basis.run} on ${basis.sha}`); continue; }
    if (c) waived.push({ label: label(c), state: c.state });
  }
  if (!suite.some((c) => c.name === SUITE_GATE) && !needed.has(SUITE_GATE)) waived.push({ label: `${SUITE_WORKFLOW} / ${SUITE_GATE}`, state: "NOT_STARTED" });
  for (const c of suite.filter((x) => !expected.has(x.name))) {
    if (c.name === SUITE_GATE && c.result === "pending" && !needed.has(c.name)) { waived.push({ label: label(c), state: c.state }); continue; }
    if (c.result !== "passed" && !(c.result === "skipped" && jobPackage(c.name, graph.jobs) === null && /\$\{\{/.test(c.name))) reasons.push(`${label(c)} is ${c.result} on the head; only package jobs and the ${SUITE_GATE} gate may be pending`);
  }
  for (const name of new Set(basis.jobs.map((j) => j.name))) {
    if (expected.has(name) || name === SUITE_GATE || /\$\{\{/.test(name)) continue;
    if (!suite.some((c) => c.name === name)) reasons.push(`${SUITE_WORKFLOW} job ${name}, which run ${basis.run} on ${basis.sha} ran, has not run on the head`);
  }
  for (const c of head.filter((x) => x.workflow !== SUITE_WORKFLOW)) if (c.result !== "passed" && c.result !== "skipped") reasons.push(`${label(c)} is ${c.result} on the head`);
  reasons.push(...requiredGaps(checks, [...needed]));
  if (reasons.length) return refuse(reasons);
  return { applies: true, reasons: [], tolerated: waived.map((w) => w.label), waived, packages: affected.packages, testOnly: affected.testOnly, basis: basis.sha, basisRun: basis.run };
}

export function readNarrow({ tree, from, head, basisRun, requiredChecks }) {
  try {
    const changed = tree.changedFiles(from, head);
    const graph = workspaceGraph(tree, head, changed);
    const affected = affectedPackages(changed, graph);
    let basis, required;
    try { basis = { sha: from, ...basisRun(from) }; } catch (error) { basis = `the ${SUITE_WORKFLOW} run on ${from} could not be read: ${firstLine(error)}`; }
    try { required = requiredChecks(); } catch (error) { required = `the checks branch protection requires could not be read: ${firstLine(error)}`; }
    return { from, head, graph, affected, basis, required };
  } catch (error) { return { from, head, error: `the tail ${from}..${head} could not be read: ${firstLine(error)}` }; }
}

export const suiteRunAt = (run, repository) => (sha) => {
  const runs = JSON.parse(run(["run", "list", "--repo", repository, "--workflow", SUITE_WORKFLOW, "--commit", sha, "--limit", "50", "--json", "databaseId,createdAt,status"]));
  const done = runs.filter((r) => String(r.status).toLowerCase() === "completed").sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  if (!done) throw new Error(`no completed ${SUITE_WORKFLOW} run on ${sha}`);
  const jobs = JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repository}/actions/runs/${done.databaseId}/jobs?filter=latest&per_page=100`])).flatMap((p) => p.jobs ?? []).map((j) => ({ name: j.name, conclusion: j.conclusion ?? j.status ?? null }));
  if (!jobs.length) throw new Error(`${SUITE_WORKFLOW} run ${done.databaseId} on ${sha} lists no jobs`);
  return { run: done.databaseId, jobs };
};

export function readProtection(run, repository, branch) {
  const required = new Set(), sources = [];
  let unreadable = null;
  try {
    const p = JSON.parse(run(["api", `repos/${repository}/branches/${branch}/protection/required_status_checks`]));
    for (const c of p.contexts ?? []) required.add(c);
    for (const c of p.checks ?? []) required.add(c.context);
    sources.push("branch protection");
  } catch (error) {
    if (/HTTP 404|not enabled|not protected/i.test(`${error.stderr ?? ""} ${error.message}`)) sources.push("branch protection (no required checks)");
    else { unreadable = firstLine(error); sources.push(`branch protection unreadable (${unreadable}); GitHub's merge state still applies it`); }
  }
  let mergeQueue = false;
  for (const rule of JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repository}/rules/branches/${branch}`])).flat()) {
    if (rule.type === "required_status_checks") for (const c of rule.parameters?.required_status_checks ?? []) required.add(c.context);
    if (rule.type === "merge_queue") mergeQueue = true;
  }
  sources.push("rulesets");
  return { required: [...required], mergeQueue, source: sources.join("; "), ...(unreadable && { unreadable }) };
}

export const requiredChecksOf = (run, repository, branch) => () => {
  const p = readProtection(run, repository, branch);
  if (p.unreadable) throw new Error(p.source);
  return p.required;
};

export const narrowText = (n) => `the unreviewed tail is narrow${n.testOnly ? " (test files only)" : ""}: it affects ${n.packages.join(", ") || "no Test Suite package"}, whose ${SUITE_WORKFLOW} jobs passed on the head; every other package's jobs passed on the head or in ${SUITE_WORKFLOW} run ${n.basisRun} on \`${n.basis}\`; not yet passed on the head: ${(n.waived ?? []).map((w) => `${w.label} (${w.state})`).join(", ") || "none"}`;

export const suiteComplete = (checks) => latestChecks(checks).some((c) => c.workflow === SUITE_WORKFLOW && c.name === SUITE_GATE && resultOf(c.state) === "passed");
