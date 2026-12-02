import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as nt from "../../../../.agents/skills/orchestrate-issues/narrow-tail.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "narrow-tail-")));
console.log(`scratch: ${tmp}`);
const git = (...args) => execFileSync("git", args, { cwd: tmp, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true }); fs.writeFileSync(path.join(tmp, file), text); };
const pkg = (dir, name, deps = {}) => put(`${dir}/package.json`, JSON.stringify({ name, dependencies: deps }));
const matrix = (rows) => ["jobs:", "  vitest:", "    strategy:", "      matrix:", "        include:", ...rows.map(([p, i, n]) => `          - { package: ${p}, shard: ${i}, shards: ${n} }`), ""].join("\n");

try {
  git("init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["core.autocrlf", "false"]]) git("config", k, v);
  put("package.json", JSON.stringify({ workspaces: ["packages/*", "!packages/skipped", "app", "app/webview", "grammar"] }));
  pkg("packages/core", "@x/core");
  pkg("packages/ui", "@x/ui", { "@x/core": "*" });
  pkg("packages/util", "@x/util");
  pkg("packages/dotted", "@x/dotted");
  pkg("packages/slash", "@x/slash");
  pkg("packages/fixtures", "@x/fixtures");
  pkg("packages/skipped", "@x/skipped");
  pkg("app", "app", { "@x/ui": "*" });
  pkg("app/webview", "webview");
  pkg("grammar", "@x/grammar");
  put("packages/core/src/core.ts", "export const core = 1;\n");
  put("packages/core/src/core.spec.ts", "export const notATest = 1;\n");
  put("packages/core/test/helper.ts", "export const helper = 1;\n");
  put("packages/core/test/core.test.ts", "import { core } from \"../src/core\";\n");
  put("packages/core/test/shared.test.ts", "export const shared = 1;\n");
  put("packages/core/src/reexport.ts", "export * from \"../test/exported.test\";\n");
  put("packages/core/test/exported.test.ts", "export { deep } from \"./deep.test\";\n");
  put("packages/core/test/deep.test.ts", "export const deep = 1;\n");
  put("packages/core/test/sibling.test.ts", "import { other } from \"./other.test\";\n");
  put("packages/core/test/other.test.ts", "export const other = 1;\n");
  put("test/tooling/check.test.mjs", "console.log(1);\n");
  put("packages/ui/src/ui.ts", "import { core } from \"@x/core\";\n");
  put("packages/util/src/util.ts", "export const util = 1;\n");
  put("packages/util/src/entry.ts", "export const values = import.meta.glob(\"../test/*.data.test.ts\", { eager: true });\n");
  put("packages/util/test/value.data.test.ts", "export const value = 1;\n");
  put("packages/util/src/reader.ts", "export const dir = new URL(\"../fixtures\", import.meta.url);\n");
  put("packages/util/fixtures/test/read.test.ts", "export const read = 1;\n");
  put("packages/util/test/plain.test.ts", "export const plain = 1;\n");
  put("packages/slash/src/globber.ts", "export const all = import.meta.glob(\"../../*/test/data/*.data.test.ts\", { eager: true });\n");
  put("packages/core/test/data/value.data.test.ts", "export const value = 1;\n");
  put("packages/util/src/inputs.ts", "export { inputs } from \"../test/reads.test\";\n");
  put("packages/util/test/reads.test.ts", "export const inputs = readdirSync(new URL(\"../../core/test/inputs\", import.meta.url));\n");
  put("packages/core/test/inputs/a.test.ts", "export const a = 1;\n");
  put("packages/ui/src/fixtures.ts", "export const all = import.meta.glob(\"../../core/test/fixtures/**\", { eager: true });\n");
  put("packages/core/test/fixtures/one/sample.test.ts", "export const sample = 1;\n");
  put("packages/fixtures/test/gone.test.ts", "const names = readdirSync(new URL(\"../../core/test/gone\", import.meta.url));\n");
  put("packages/dotted/test/scan.test.ts", "const scanned = readdirSync(new URL(\"../../util/test\", import.meta.url));\n");
  put("packages/dotted/src/dotted.ts", "export * from \"./../../util/src/util?raw\";\n");
  put("packages/slash/src/slash.ts", "const p = \"..\\\\..\\\\util\\\\src\\\\util.ts\";\n");
  put("packages/fixtures/test/uses.test.ts", "import { shared } from \"../../core/test/shared.test\";\n");
  put("app/src/main.ts", "import { util } from \"../../packages/util/src/util\";\nimport { ui } from \"@x/ui\";\n");
  put("app/webview/src/view.ts", "export { slash } from \"../../../packages/slash/src/slash\";\n");
  put("grammar/src/grammar.yaml", "name: x\n");
  put("README.md", "root\n");
  put("packages/util/workflow-note.md", "{ package: packages/ghost, shard: 1, shards: 1 }\n");
  put(nt.SUITE_FILE, matrix([["app", 1, 1], ["packages/core", 1, 1], ["packages/dotted", 1, 1], ["packages/fixtures", 1, 1], ["packages/slash", 1, 1], ["packages/ui", 1, 2], ["packages/ui", 2, 2], ["packages/util", 1, 1]]));
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");
  const tree = nt.treeReader(tmp);
  const graph = nt.workspaceGraph(tree, base);
  assert.deepEqual(graph.workspaces, ["app", "app/webview", "grammar", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"], "workspaces expand globs, drop negations and need a package.json");
  assert.deepEqual(graph.jobs, ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"], "the packages the Test Suite tests come from its matrix");
  assert.deepEqual(graph.jobNames, ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui (1/2)", "packages/ui (2/2)", "packages/util"], "every matrix job is expected by name, shards included");
  assert.deepEqual(graph.edges, [["packages/core", "packages/slash"], ["packages/core", "packages/ui"], ["packages/core", "packages/util"], ["packages/slash", "app/webview"], ["packages/ui", "app"], ["packages/util", "app"], ["packages/util", "packages/dotted"], ["packages/util", "packages/slash"]], "edges come from declared dependencies and from ../, ./../ and backslash paths in src files into another workspace, with query suffixes dropped");
  assert.deepEqual(graph.testReads, [["packages/core", "packages/fixtures"]], "a test's reference into another workspace makes only the reading package depend on it, not that package's dependents");

  const affected = (files) => nt.affectedPackages(files, graph);
  const testOnly = affected(["packages/core/test/core.test.ts"]);
  assert.deepEqual([testOnly.narrow, testOnly.testOnly, testOnly.packages], [true, true, ["packages/core"]], "a test file under a test directory affects only its own package");
  assert.deepEqual(affected(["packages/core/src/core.ts"]).packages, ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"], "a source change affects every package that depends on it, transitively");
  assert.deepEqual([affected(["packages/core/src/core.spec.ts"]).testOnly, affected(["packages/core/src/core.spec.ts"]).packages], [false, ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"]], "a .spec name outside a test directory is source, since a package scan can read it");
  assert.deepEqual(affected(["packages/core/test/shared.test.ts"]).packages, ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"],"a test file another workspace imports by path is source");
  assert.deepEqual([affected(["packages/core/test/exported.test.ts"]).testOnly, affected(["packages/core/test/exported.test.ts"]).packages], [false, ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"]], "a test-path file its own package's source re-exports is source");
  assert.deepEqual([affected(["packages/core/test/deep.test.ts"]).testOnly, affected(["packages/core/test/deep.test.ts"]).packages], [false, ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"]], "a test-path file reached from source through another test-path file is source too");
  assert.deepEqual([affected(["packages/core/test/other.test.ts"]).testOnly, affected(["packages/core/test/other.test.ts"]).packages], [true, ["packages/core"]], "a test file only its own package's tests import stays a test file");
  const tooling = affected(["test/tooling/check.test.mjs"]);
  assert.deepEqual([tooling.narrow, tooling.reasons], [false, ["the tail changes test/tooling/check.test.mjs, outside every workspace package"]], "a test file outside every workspace waits for the full suite: which other workflow must report for it cannot be read here");
  assert.deepEqual([affected(["packages/util/test/value.data.test.ts"]).testOnly, affected(["packages/util/test/value.data.test.ts"]).packages], [false, ["app", "packages/dotted", "packages/slash", "packages/util"]], "a test-path file a source glob loads is source");
  assert.deepEqual([affected(["packages/util/fixtures/test/read.test.ts"]).testOnly, affected(["packages/util/fixtures/test/read.test.ts"]).packages], [false, ["app", "packages/dotted", "packages/slash", "packages/util"]], "a test-path file under a directory source reads is source");
  assert.deepEqual([affected(["packages/util/test/plain.test.ts"]).testOnly, affected(["packages/util/test/plain.test.ts"]).packages], [true, ["packages/dotted", "packages/util"]], "a test file outside every glob and directory source names stays a test file, and also affects the package whose tests read its directory");
  assert.ok(graph.dirRefs.some(([dir, reader, kind]) => dir === "packages/util/test" && reader === "packages/dotted" && kind === "test") && graph.edges.some(([to, from]) => to === "packages/util" && from === "packages/dotted"), "a test that reads another package's directory records the read and depends on that package");
  const scanned = nt.affectedPackages(["x/test/a.test.ts"], { workspaces: ["x", "y", "z"], edges: [["x", "z"]], referenced: [], dirRefs: [["", "y", "test"]], jobs: ["x", "y", "z"] });
  assert.deepEqual([scanned.testOnly, scanned.packages], [true, ["x", "y"]], "a test that reads the repository root is affected by every test file, without reaching the changed package's dependents");
  assert.deepEqual(nt.matrixJobs(["jobs:", "  other:", "    with: { package: packages/ghost, shard: 1, shards: 1 }", "  vitest:", "    strategy:", "      matrix:", "        include:", "          - { package: a, shard: 1, shards: 2 }", "          # a comment", "          - { package: a, shard: 2, shards: 2 }", "    name: x", "          - { package: b, shard: 1, shards: 1 }"].join("\n")), [{ package: "a", shard: 1, shards: 2 }, { package: "a", shard: 2, shards: 2 }], "the matrix is read from its include block alone, as the matrix check reads it");
  const globbed = affected(["packages/core/test/data/value.data.test.ts"]);
  assert.deepEqual([globbed.testOnly, globbed.packages.includes("packages/slash")], [false, true], "a glob spanning workspaces makes its reader depend on every workspace it matches in");
  const inputRead = affected(["packages/core/test/inputs/a.test.ts"]);
  assert.deepEqual([inputRead.testOnly, inputRead.packages], [false, ["app", "packages/core", "packages/dotted", "packages/slash", "packages/util"]], "a directory read by a test file that runtime code imports carries a change on to the reader's dependents");
  const deletion = nt.affectedPackages(["packages/core/test/gone/only.test.ts"], nt.workspaceGraph(tree, base, ["packages/core/test/gone/only.test.ts"]));
  assert.deepEqual(deletion.packages, ["packages/core", "packages/fixtures"], "a directory that exists only in the tail's changed paths, such as one whose last file the tail deletes, still counts as read");
  assert.ok(affected(["packages/slash/src/slash.ts"]).packages.includes("app"), "a dependency of a nested workspace reaches the workspace around it, whose job tests the nested code");
  assert.equal(affected(["packages/core/test/fixtures/one/sample.test.ts"]).testOnly, false, "a trailing globstar matches files at any depth under its directory");
  assert.deepEqual(affected(["packages/core/test/helper.ts"]).packages, ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"], "a test helper is source: other packages may import it");
  assert.deepEqual(affected(["packages/util/src/util.ts"]).packages, ["app", "packages/dotted", "packages/slash", "packages/util"], "every equivalent spelling of a relative path makes its referrer a dependent");
  assert.deepEqual(affected(["packages/core/test/core.test.ts", "packages/ui/src/ui.ts"]).packages, affected(["packages/ui/src/ui.ts", "packages/core/test/core.test.ts"]).packages, "the order of the changed files does not matter");
  assert.deepEqual(affected(["packages/ui/test/ui.test.ts", "packages/core/src/core.ts"]).packages, ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"], "a test change in a package does not stop a later source change from reaching that package's dependents");
  assert.deepEqual([affected(["app/webview/src/view.ts"]).narrow, affected(["app/webview/src/view.ts"]).packages], [true, ["app"]], "a nested workspace is tested by its enclosing package");
  for (const [files, reason] of [[["README.md"], /README\.md, outside every workspace package/], [["packages/skipped/x.ts"], /outside every workspace package/], [["grammar/src/grammar.yaml"], /in no package the Test Suite workflow tests/], [["packages/core/src/core.ts", nt.SUITE_FILE], /test-suite\.yml, outside every workspace package/], [[], /changes no file/]]) {
    const a = affected(files);
    assert.equal(a.narrow, false, `${files.join(", ")} is not narrow`);
    assert.match(a.reasons.join("; "), reason);
  }

  put("packages/core/test/core.test.ts", "import { core } from \"../src/core\";\nconsole.log(core);\n");
  git("commit", "-q", "-am", "test: tail");
  const head = git("rev-parse", "HEAD");
  const read = nt.readNarrow({ tree, from: base, head, basisRun: (sha) => { assert.equal(sha, base); return { run: 7, jobs: [{ name: "app", conclusion: "success" }] }; }, requiredChecks: () => [] });
  assert.deepEqual([read.affected.packages, read.affected.testOnly, read.basis.sha, read.basis.run, read.required], [["packages/core"], true, base, 7, []], "the tail is read from the git diff of its range");
  assert.match(nt.readNarrow({ tree, from: base, head, basisRun: () => { throw new Error("HTTP 502"); }, requiredChecks: () => [] }).basis, /could not be read: HTTP 502/);
  assert.match(nt.readNarrow({ tree, from: base, head, basisRun: () => ({ run: 7, jobs: [] }), requiredChecks: () => { throw new Error("HTTP 403"); } }).required, /branch protection requires could not be read: HTTP 403/);
  assert.match(nt.readNarrow({ tree, from: "0".repeat(40), head, basisRun: () => ({}), requiredChecks: () => [] }).error, /could not be read/);

  const runs = (list, jobsOf) => (args) => (args[0] === "run" ? JSON.stringify(list) : JSON.stringify([{ jobs: jobsOf(Number(args.at(-1).split("/")[5])) }]));
  const ok = (name) => ({ name, conclusion: "success" });
  assert.deepEqual(nt.suiteRunAt(runs([{ databaseId: 1, createdAt: "2026-01-01T00:00:00Z", status: "completed" }, { databaseId: 2, createdAt: "2026-01-02T00:00:00Z", status: "completed" }, { databaseId: 3, createdAt: "2026-01-03T00:00:00Z", status: "in_progress" }], (id) => [ok(`job-${id}`)]), "o/r")(base), { run: 2, jobs: [ok("job-2")] }, "the basis is the latest completed run alone, never a merge of runs");
  assert.throws(() => nt.suiteRunAt(runs([{ databaseId: 1, createdAt: "2026-01-01T00:00:00Z", status: "completed" }, { databaseId: 2, createdAt: "2026-01-02T00:00:00Z", status: "completed" }], (id) => (id === 1 ? [ok("app")] : [])), "o/r")(base), /run 2 on .* lists no jobs/, "a latest run with no jobs is not replaced by an older one");
  assert.throws(() => nt.suiteRunAt(runs([{ databaseId: 3, createdAt: "2026-01-03T00:00:00Z", status: "in_progress" }], () => []), "o/r")(base), /no completed Test Suite run/);
  const protection = (contexts, rules, fail) => (args) => { if (args[1].endsWith("required_status_checks")) { if (fail) throw Object.assign(new Error(fail), { stderr: fail }); return JSON.stringify({ contexts }); } return JSON.stringify([rules.map((c) => ({ type: "required_status_checks", parameters: { required_status_checks: [{ context: c }] } }))]); };
  assert.deepEqual(nt.requiredChecksOf(protection(["test-suite"], ["app"]), "o/r", "main")(), ["test-suite", "app"]);
  assert.deepEqual(nt.requiredChecksOf(protection([], ["app"], "HTTP 404: Branch not protected"), "o/r", "main")(), ["app"], "an unprotected branch still reads its rulesets");
  assert.throws(() => nt.requiredChecksOf(protection([], [], "HTTP 403: Resource not accessible"), "o/r", "main")(), /HTTP 403/, "unreadable protection is an error, not an empty list");
  assert.deepEqual(nt.readProtection(protection([], ["app"], "HTTP 403: Resource not accessible"), "o/r", "main"), { required: ["app"], mergeQueue: false, source: "branch protection unreadable (HTTP 403: Resource not accessible); GitHub's merge state still applies it; rulesets", unreadable: "HTTP 403: Resource not accessible" }, "the merge gate's reader reports unreadable protection without failing");

  const suite = (name, state, startedAt = "2026-01-01T00:00:00Z") => ({ name, workflow: nt.SUITE_WORKFLOW, state, startedAt });
  const basisJobs = ["app", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui (1/2)", "packages/ui (2/2)", "packages/util", "Luau corpus gate", "changes / detect", "test-suite"].map(ok);
  const narrow = (files, jobs = basisJobs, more = {}) => ({ from: base, head, graph, affected: affected(files), basis: { sha: base, run: 7, jobs }, required: [], ...more });
  const headChecks = [suite("changes / detect", "SUCCESS"), suite("Luau corpus gate", "SUCCESS"), suite("packages/core", "SUCCESS"), suite("packages/ui (1/2)", "IN_PROGRESS"), suite("app", "QUEUED"), suite(nt.SUITE_GATE, "PENDING"), { name: "hook-tests", workflow: "Hook Tests", state: "SUCCESS" }];
  const testTail = ["packages/core/test/core.test.ts"];
  const passed = nt.narrowCi({ checks: headChecks, narrow: narrow(testTail) });
  assert.deepEqual([passed.applies, passed.packages, passed.testOnly, passed.basisRun, passed.tolerated], [true, ["packages/core"], true, 7, ["Test Suite / app", "Test Suite / packages/ui (1/2)", "Test Suite / test-suite"]], passed.reasons.join("; "));
  assert.deepEqual(passed.waived.map((w) => w.state), ["QUEUED", "IN_PROGRESS", "PENDING"], "the waived checks keep their states");
  const noGate = nt.narrowCi({ checks: headChecks.filter((c) => c.name !== nt.SUITE_GATE), narrow: narrow(testTail) });
  assert.deepEqual([noGate.applies, noGate.waived.at(-1)], [true, { label: "Test Suite / test-suite", state: "NOT_STARTED" }], `the aggregate gate job, which GitHub creates only after every package job ends, may be absent: ${noGate.reasons.join("; ")}`);
  assert.match(nt.narrowCi({ checks: headChecks.filter((c) => c.name !== nt.SUITE_GATE), required: [nt.SUITE_GATE], narrow: narrow(testTail) }).reasons.join("; "), /required check test-suite has not run on the head/, "an absent gate protection requires still holds the merge");
  assert.match(nt.narrowText(passed), /^the unreviewed tail is narrow \(test files only\): it affects packages\/core, whose Test Suite jobs passed on the head; every other package's jobs passed on the head or in Test Suite run 7 on `[0-9a-f]{40}`; not yet passed on the head: Test Suite \/ app \(QUEUED\), Test Suite \/ packages\/ui \(1\/2\) \(IN_PROGRESS\), Test Suite \/ test-suite \(PENDING\)$/);
  const named = nt.narrowCi({ checks: [...headChecks, suite("packages/util", "SUCCESS"), suite("packages/dotted", "SUCCESS"), suite("packages/slash", "SUCCESS")], narrow: narrow(["packages/util/src/util.ts"]) });
  assert.deepEqual([named.applies, named.reasons], [false, ["affected package job Test Suite / app is pending on the head"]], "a package change waits for its dependents");
  const namedGreen = nt.narrowCi({ checks: [...headChecks.filter((c) => c.name !== "app"), suite("app", "SUCCESS"), suite("packages/util", "SUCCESS"), suite("packages/dotted", "SUCCESS"), suite("packages/slash", "SUCCESS")], narrow: narrow(["packages/util/src/util.ts"]) });
  assert.deepEqual([namedGreen.applies, namedGreen.packages, namedGreen.testOnly], [true, ["app", "packages/dotted", "packages/slash", "packages/util"], false], `a tail confined to named packages merges on their results: ${namedGreen.reasons.join("; ")}`);
  const uiTail = ["packages/ui/test/ui.test.ts"];
  for (const [why, input, reason] of [
    ["an affected package that has not passed", { checks: headChecks.map((c) => (c.name === "packages/core" ? suite("packages/core", "IN_PROGRESS") : c)) }, /affected package job Test Suite \/ packages\/core is pending/],
    ["an affected package that never ran", { checks: headChecks.filter((c) => c.name !== "packages/core") }, /affected package job packages\/core has not run on the head/],
    ["an affected shard missing from the head", { narrow: narrow(uiTail), checks: [...headChecks.filter((c) => !c.name.startsWith("packages/ui")), suite("packages/ui (1/2)", "SUCCESS")] }, /affected package job packages\/ui \(2\/2\) has not run on the head/],
    ["an unaffected shard missing from the basis and the head", { narrow: narrow(testTail, basisJobs.filter((j) => j.name !== "packages/ui (2/2)")) }, /unaffected package job packages\/ui \(2\/2\) has not passed on the head or in Test Suite run 7/],
    ["an unaffected package that never passed on the basis", { narrow: narrow(testTail, basisJobs.filter((j) => j.name !== "app")) }, /unaffected package job app has not passed on the head or in/],
    ["an unaffected package job explicitly skipped on the head", { checks: headChecks.map((c) => (c.name === "app" ? suite("app", "SKIPPED") : c)) }, /unaffected package job Test Suite \/ app was skipped on the head/],
    ["an unaffected package that failed on the head", { checks: headChecks.map((c) => (c.name === "app" ? suite("app", "FAILURE") : c)) }, /Test Suite \/ app FAILURE on the head/],
    ["a cancelled row behind an earlier queued row", { checks: [...headChecks, suite("app", "CANCELLED", "2026-01-02T00:00:00Z")] }, /Test Suite \/ app CANCELLED on the head/],
    ["a skipped basis job", { narrow: narrow(testTail, basisJobs.map((j) => (j.name === "app" ? { ...j, conclusion: "skipped" } : j))) }, /unaffected package job app has not passed/],
    ["a required test-suite gate", { required: [nt.SUITE_GATE] }, /Test Suite \/ test-suite is pending on the head; only package jobs and the test-suite gate may be pending/],
    ["a required unaffected package job", { narrow: narrow(testTail, basisJobs, { required: ["app"] }) }, /app is required by branch protection and has not passed on the head/],
    ["a required check that has not run", { required: ["deploy-preview"] }, /required check deploy-preview has not run on the head/],
    ["a required check that was skipped", { required: ["typecheck"], checks: [...headChecks, { name: "typecheck", workflow: "Typecheck", state: "SKIPPED" }] }, /required check Typecheck \/ typecheck is skipped on the head/],
    ["the Luau corpus gate missing from the head", { checks: headChecks.filter((c) => c.name !== "Luau corpus gate") }, /Test Suite job Luau corpus gate, which run 7 on .* ran, has not run on the head/],
    ["another Test Suite job pending", { checks: headChecks.map((c) => (c.name === "Luau corpus gate" ? suite("Luau corpus gate", "IN_PROGRESS") : c)) }, /Luau corpus gate is pending on the head/],
    ["another workflow pending", { checks: [...headChecks, { name: "typecheck", workflow: "Typecheck", state: "IN_PROGRESS" }] }, /Typecheck \/ typecheck is pending on the head/],
    ["a tail touching anything else", { narrow: narrow([...testTail, "README.md"]) }, /README\.md, outside every workspace package/],
    ["an unread basis", { narrow: { ...narrow(testTail), basis: "the Test Suite run could not be read" } }, /could not be read/],
    ["unread protection", { narrow: narrow(testTail, basisJobs, { required: "the checks branch protection requires could not be read: HTTP 403" }) }, /HTTP 403/],
    ["no tail read", { narrow: null }, /no accepted unreviewed tail was read/],
  ]) {
    const r = nt.narrowCi({ checks: headChecks, narrow: narrow(testTail), ...input });
    assert.equal(r.applies, false, `${why} waits for the full suite`);
    assert.deepEqual(r.tolerated, [], why);
    assert.match(r.reasons.join("; "), reason, why);
  }
  const rerun = nt.narrowCi({ checks: [suite("app", "FAILURE"), ...headChecks.filter((c) => c.name !== "app"), suite("app", "SUCCESS", "2026-01-02T00:00:00Z")], narrow: narrow(testTail) });
  assert.equal(rerun.applies, true, `a check's latest run counts: ${rerun.reasons.join("; ")}`);
  assert.deepEqual(nt.latestChecks([{ name: "windows/smoke", workflow: "Preview", state: "FAILURE", startedAt: "2026-01-01T00:00:00Z" }, { name: "smoke", workflow: "Preview/windows", state: "SUCCESS", startedAt: "2026-01-02T00:00:00Z" }]).map((c) => c.state), ["FAILURE", "SUCCESS"], "checks whose workflow and job names join to the same text stay separate");
  assert.deepEqual(nt.requiredGaps([{ name: "typecheck", workflow: "Other", state: "SUCCESS" }, { name: "typecheck", workflow: "Typecheck", state: "SKIPPED" }], ["typecheck", "deploy"]), ["required check Typecheck / typecheck is skipped on the head", "required check deploy has not run on the head"], "every row of a required check must pass, whatever workflow lists it first");
  const twoRows = nt.narrowCi({ required: ["typecheck"], checks: [...headChecks, { name: "typecheck", workflow: "Other", state: "SUCCESS" }, { name: "typecheck", workflow: "Typecheck", state: "SKIPPED" }], narrow: narrow(testTail) });
  assert.match(twoRows.reasons.join("; "), /required check Typecheck \/ typecheck is skipped on the head/, "a passing row of the same name does not hide a skipped required one");
  assert.deepEqual([nt.suiteComplete([suite(nt.SUITE_GATE, "SUCCESS")]), nt.suiteComplete([suite("app", "SUCCESS")]), nt.suiteComplete([suite(nt.SUITE_GATE, "SUCCESS", "2026-01-01T00:00:00Z"), suite(nt.SUITE_GATE, "IN_PROGRESS", "2026-01-02T00:00:00Z")])], [true, false, false], "the suite is complete only once its gate job's latest run passed");
  assert.equal(nt.jobPackage("packages/ui (2/2)", graph.jobs), "packages/ui");
  assert.equal(nt.jobPackage("Luau corpus gate", graph.jobs), null);
  console.log("narrow-tail: affected packages, dependents, the basis run, protection and the narrow CI rule hold");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
