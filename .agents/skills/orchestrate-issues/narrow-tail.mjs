import { execFileSync } from "node:child_process";

export const SUITE_WORKFLOW = "Test Suite";
export const SUITE_GATE = "test-suite";
export const SUITE_FILE = ".github/workflows/test-suite.yml";
export const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

const PASSED = new Set(["SUCCESS", "NEUTRAL"]);
const PENDING = new Set(["", "PENDING", "QUEUED", "IN_PROGRESS", "EXPECTED", "WAITING", "REQUESTED"]);
const resultOf = (state) => { const s = String(state ?? "").toUpperCase(); return PASSED.has(s) ? "passed" : s === "SKIPPED" ? "skipped" : PENDING.has(s) ? "pending" : "failed"; };
const label = (c) => (c.workflow ? `${c.workflow} / ${c.name}` : c.name);
const within = (file, dir) => file === dir || file.startsWith(`${dir}/`);
const posix = (p) => p.split("/").reduce((out, part) => (part === ".." ? out.slice(0, -1) : part === "." || part === "" ? out : [...out, part]), []).join("/");

export function treeReader(checkout) {
  const git = (...args) => execFileSync("git", args, { cwd: checkout, encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  return {
    changedFiles: (from, to) => git("diff", "--name-only", "-z", "--no-renames", from, to).split("\0").filter(Boolean),
    show: (rev, file) => { try { return git("show", `${rev}:${file}`); } catch { return null; } },
    dirs: (rev, dir) => git("ls-tree", "-d", "--name-only", rev, `${dir}/`).split("\n").filter(Boolean),
    relativeStrings: (rev, dirs) => {
      let out;
      try { out = git("grep", "-I", "-o", "-E", "['\"`]\\.\\./[^'\"`[:space:]]*['\"`]", rev, "--", ...dirs); } catch (error) { if (error.status === 1) return []; throw error; }
      return out.split("\n").filter(Boolean).map((line) => { const rest = line.slice(rev.length + 1), at = rest.indexOf(":"); return { file: rest.slice(0, at), spec: rest.slice(at + 2, -1) }; });
    },
  };
}

export function workspaceGraph(tree, rev) {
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
  const edges = new Set();
  const byName = new Map(workspaces.filter((w) => w.name).map((w) => [w.name, w.dir]));
  for (const w of workspaces) for (const d of w.deps) if (byName.has(d) && byName.get(d) !== w.dir) edges.add(`${byName.get(d)}\n${w.dir}`);
  for (const { file, spec } of tree.relativeStrings(rev, workspaces.map((w) => w.dir))) {
    const from = owner(file), to = owner(posix(`${file.split("/").slice(0, -1).join("/")}/${spec}`));
    if (from && to && from !== to) edges.add(`${to}\n${from}`);
  }
  const suite = tree.show(rev, SUITE_FILE) ?? "";
  const jobs = [...new Set([...suite.matchAll(/\{\s*package:\s*([^,\s}]+)/g)].map((m) => m[1]))].sort();
  return { workspaces: workspaces.map((w) => w.dir), edges: [...edges].map((e) => e.split("\n")).sort(), jobs };
}

export function affectedPackages(files, graph) {
  const enclosing = (file) => graph.workspaces.filter((d) => within(file, d));
  const dependents = new Map();
  for (const [to, from] of graph.edges) (dependents.get(to) ?? dependents.set(to, new Set()).get(to)).add(from);
  const outside = [], untested = [], touched = new Set(), affected = new Set();
  for (const file of files) {
    const dirs = enclosing(file);
    if (!dirs.length) { outside.push(file); continue; }
    if (!dirs.some((d) => graph.jobs.includes(d))) untested.push(file);
    for (const d of dirs) touched.add(d);
    const queue = [...dirs];
    for (const d of dirs) affected.add(d);
    if (TEST_FILE.test(file)) continue;
    while (queue.length) for (const next of dependents.get(queue.shift()) ?? []) if (!affected.has(next)) { affected.add(next); queue.push(next); }
  }
  const reasons = [
    ...(files.length ? [] : ["the tail changes no file"]),
    ...(outside.length ? [`the tail changes ${outside.join(", ")}, outside every workspace package`] : []),
    ...(untested.length ? [`the tail changes ${untested.join(", ")}, in no package the ${SUITE_WORKFLOW} workflow tests`] : []),
  ];
  return {
    narrow: reasons.length === 0, reasons,
    testOnly: files.length > 0 && files.every((f) => TEST_FILE.test(f)),
    touched: [...touched].sort(), packages: [...affected].filter((d) => graph.jobs.includes(d)).sort(),
  };
}

export const jobPackage = (name, jobs) => { const base = String(name).replace(/ \(\d+\/\d+\)$/, ""); return jobs.includes(base) ? base : null; };

export function narrowCi({ checks, required = [], narrow }) {
  if (!narrow) return { applies: false, reasons: ["no accepted unreviewed tail was read for the head"], tolerated: [] };
  if (narrow.error) return { applies: false, reasons: [narrow.error], tolerated: [] };
  const { affected, graph, basis } = narrow;
  if (!affected.narrow) return { applies: false, reasons: affected.reasons, tolerated: [] };
  if (typeof basis === "string") return { applies: false, reasons: [basis], tolerated: [] };
  const head = checks.map((c) => ({ ...c, result: resultOf(c.state) }));
  const suite = head.filter((c) => c.workflow === SUITE_WORKFLOW), reasons = [], tolerated = [];
  const basisPassed = new Set(basis.jobs.filter((j) => resultOf(j.conclusion) === "passed").map((j) => j.name));
  for (const p of affected.packages) {
    const own = suite.filter((c) => jobPackage(c.name, graph.jobs) === p);
    if (!own.length) reasons.push(`no ${SUITE_WORKFLOW} job of affected package ${p} has run on the head`);
    for (const c of own) if (c.result !== "passed") reasons.push(`affected package job ${label(c)} is ${c.result} on the head`);
  }
  for (const p of graph.jobs.filter((d) => !affected.packages.includes(d))) {
    const names = new Set([...suite.filter((c) => jobPackage(c.name, graph.jobs) === p).map((c) => c.name), ...basis.jobs.filter((j) => jobPackage(j.name, graph.jobs) === p).map((j) => j.name)]);
    if (!names.size) reasons.push(`unaffected package ${p} has no ${SUITE_WORKFLOW} job on the head or on ${basis.sha}`);
    for (const name of names) {
      const c = suite.find((x) => x.name === name);
      if (c?.result === "passed") continue;
      if (c?.result === "failed") { reasons.push(`${label(c)} failed on the head`); continue; }
      if (!basisPassed.has(name)) { reasons.push(`unaffected package job ${name} has not passed on the head or on ${basis.sha}`); continue; }
      if (c) tolerated.push(label(c));
    }
  }
  for (const c of suite.filter((x) => !jobPackage(x.name, graph.jobs))) {
    if (c.name === SUITE_GATE && c.result === "pending" && !required.includes(c.name)) { tolerated.push(label(c)); continue; }
    if (c.result !== "passed") reasons.push(`${label(c)} is ${c.result} on the head; only package jobs and the ${SUITE_GATE} gate may be pending`);
  }
  for (const c of head.filter((x) => x.workflow !== SUITE_WORKFLOW)) if (c.result !== "passed" && c.result !== "skipped") reasons.push(`${label(c)} is ${c.result} on the head`);
  return reasons.length ? { applies: false, reasons, tolerated: [] } : { applies: true, reasons: [], tolerated, packages: affected.packages, testOnly: affected.testOnly, basis: basis.sha };
}

export function readNarrow({ tree, from, head, basisJobs }) {
  try {
    const graph = workspaceGraph(tree, head);
    const affected = affectedPackages(tree.changedFiles(from, head), graph);
    let basis;
    try { basis = { sha: from, jobs: basisJobs(from) }; } catch (error) { basis = `the ${SUITE_WORKFLOW} jobs on ${from} could not be read: ${String(error.stderr || error.message).trim().split("\n")[0]}`; }
    return { from, head, graph, affected, basis };
  } catch (error) { return { from, head, error: `the tail ${from}..${head} could not be read: ${String(error.stderr || error.message).trim().split("\n")[0]}` }; }
}

export const suiteJobsAt = (run, repository) => (sha) => {
  const runs = JSON.parse(run(["run", "list", "--repo", repository, "--workflow", SUITE_WORKFLOW, "--commit", sha, "--limit", "20", "--json", "databaseId,createdAt"]));
  const latest = new Map();
  for (const r of runs.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
    for (const j of JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repository}/actions/runs/${r.databaseId}/jobs?filter=latest&per_page=100`])).flatMap((p) => p.jobs ?? [])) latest.set(j.name, { name: j.name, conclusion: j.conclusion ?? j.status ?? null });
  }
  return [...latest.values()];
};
