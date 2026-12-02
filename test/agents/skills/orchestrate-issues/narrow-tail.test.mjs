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
const matrix = (rows) => ["jobs:", "  vitest:", "    strategy:", "      matrix:", "        include:", ...rows.map(([p, i, n]) => `          - { package: ${p}, shard: ${i}, shards: ${n} }`), ""].join("\n");

try {
  git("init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["core.autocrlf", "false"]]) git("config", k, v);
  put("package.json", JSON.stringify({ workspaces: ["packages/*", "!packages/skipped", "app", "app/webview", "grammar"] }));
  for (const dir of ["packages/core", "packages/ui", "packages/util", "packages/plain", "packages/scan", "packages/skipped", "app", "app/webview", "grammar"]) put(dir + "/package.json", JSON.stringify({ name: dir }));
  const files = {
    "packages/core/src/core.ts": "export const core = 1;\n",
    "packages/core/src/core.spec.ts": "export const notATest = 1;\n",
    "packages/core/src/reader.ts": "export const dir = new URL(\"../test/inputs\", import.meta.url);\n",
    "packages/core/src/gone.ts": "export const dir = new URL(\"../test/gone\", import.meta.url);\n",
    "packages/core/test/helper.ts": "export const helper = 1;\n",
    "packages/core/test/core.test.ts": "import { core } from \"../src/core\";\n",
    "packages/core/test/shared.test.ts": "export const shared = 1;\n",
    "packages/core/test/sibling.test.ts": "import { other } from \"./other.test\";\n",
    "packages/core/test/other.test.ts": "export const other = 1;\n",
    "packages/core/test/odd.test.ts": "export const odd = 1;\n",
    "packages/core/test/bs.test.ts": "export const bs = 1;\n",
    "packages/core/test/data/value.data.test.ts": "export const value = 1;\n",
    "packages/core/test/fixtures/one/sample.test.ts": "export const sample = 1;\n",
    "packages/core/test/inputs/a.test.ts": "export const a = 1;\n",
    "packages/ui/src/ui.ts": "export const ui = 1;\n",
    "packages/ui/src/fixtures.ts": "export const all = import.meta.glob(\"../../core/test/fixtures/**\", { eager: true });\n",
    "packages/ui/test/uses.test.ts": "import { shared } from \"../../core/test/shared.test\";\n",
    "packages/util/src/entry.ts": "export const values = import.meta.glob(\"../../core/test/data/*.data.test.ts\", { eager: true });\n",
    "packages/util/scripts/build.mjs": "const out = \"../../core/dist\";\n",
    "packages/util/test/odd.test.ts": "import { odd } from \"./../../core/test/odd.test\";\n",
    "packages/util/test/bs.test.ts": "const p = \"..\\\\..\\\\core\\\\test\\\\bs.test.ts\";\n",
    "packages/plain/src/plain.ts": "export const plain = 1;\n",
    "packages/plain/test/plain.test.ts": "import { plain } from \"../src/plain\";\n",
    "packages/scan/test/scan.test.ts": "const root = new URL(\"../../..\", import.meta.url);\n",
    "app/src/main.ts": "export const main = 1;\n",
    "app/webview/src/view.ts": "export const view = 1;\n",
    "app/webview/test/view.test.ts": "import { view } from \"../src/view\";\n",
    "grammar/test/grammar.test.ts": "export const g = 1;\n",
    "test/tooling/check.test.mjs": "console.log(1);\n",
    "README.md": "root\n",
  };
  for (const [name, text] of Object.entries(files)) put(name, text);
  put(nt.SUITE_FILE, matrix([["app", 1, 1], ["packages/core", 1, 1], ["packages/plain", 1, 1], ["packages/scan", 1, 1], ["packages/ui", 1, 2], ["packages/ui", 2, 2], ["packages/util", 1, 1]]));
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");
  const tree = nt.treeReader(tmp);
  const graph = nt.workspaceGraph(tree, base);
  assert.deepEqual(graph.workspaces, ["app", "app/webview", "grammar", "packages/core", "packages/plain", "packages/scan", "packages/ui", "packages/util"], "workspaces expand globs, drop negations and need a package.json");
  assert.deepEqual(graph.jobs, ["app", "packages/core", "packages/plain", "packages/scan", "packages/ui", "packages/util"], "the packages the Test Suite tests come from its matrix");
  assert.deepEqual(graph.jobNames, ["app", "packages/core", "packages/plain", "packages/scan", "packages/ui (1/2)", "packages/ui (2/2)", "packages/util"], "every matrix job is expected by name, shards included");
  assert.deepEqual(graph.readers, ["packages/scan", "packages/ui", "packages/util"], "a package whose tests, scripts or configuration read outside it, through a file, a ./ or backslash path or the repository root, is a reader");
  assert.deepEqual(graph.sourceReads.map(([dir]) => dir), ["packages/core/test/inputs"], "only source files' directory reads are recorded as source reads");

  const affected = (changed, g = graph) => nt.affectedPackages(changed, g);
  const testOnly = affected(["packages/core/test/core.test.ts"]);
  assert.deepEqual([testOnly.narrow, testOnly.packages], [true, ["packages/core", "packages/scan", "packages/ui", "packages/util"]], "a package test file affects its own package and every reading package");
  assert.deepEqual(affected(["packages/plain/test/plain.test.ts", "packages/core/test/core.test.ts"]).packages, ["packages/core", "packages/plain", "packages/scan", "packages/ui", "packages/util"], "a tail of test files in several packages affects each of them; app is waived");
  assert.deepEqual(affected(["app/webview/test/view.test.ts"]).packages, ["app", "packages/scan", "packages/ui", "packages/util"], "a test file in a nested workspace is tested by the workspace around it");
  for (const [changed, reason, why] of [
    [["packages/core/src/core.ts"], /core\.ts, which is not a package test file/, "a source file"],
    [["packages/core/test/core.test.ts", "packages/ui/src/ui.ts"], /ui\.ts, which is not a package test file/, "a test file with a source file"],
    [["packages/core/src/core.spec.ts"], /core\.spec\.ts, which is not a package test file/, "a .spec name outside a test directory"],
    [["packages/core/test/helper.ts"], /helper\.ts, which is not a package test file/, "a test helper"],
    [["packages/core/test/shared.test.ts"], /shared\.test\.ts, which packages\/ui\/test\/uses\.test\.ts names by path/, "a test file another workspace's test imports"],
    [["packages/core/test/other.test.ts"], /other\.test\.ts, which packages\/core\/test\/sibling\.test\.ts names by path/, "a test file its own package's test imports"],
    [["packages/core/test/odd.test.ts"], /odd\.test\.ts, which packages\/util\/test\/odd\.test\.ts names by path/, "a test file named by a ./../ path"],
    [["packages/core/test/bs.test.ts"], /bs\.test\.ts, which packages\/util\/test\/bs\.test\.ts names by path/, "a test file named by a backslash path"],
    [["packages/core/test/data/value.data.test.ts"], /value\.data\.test\.ts, which packages\/util\/src\/entry\.ts names by path/, "a test file a glob across workspaces matches"],
    [["packages/core/test/fixtures/one/sample.test.ts"], /sample\.test\.ts, which packages\/ui\/src\/fixtures\.ts names by path/, "a test file a trailing globstar matches"],
    [["packages/core/test/inputs/a.test.ts"], /a\.test\.ts, under packages\/core\/test\/inputs, which the source file packages\/core\/src\/reader\.ts reads/, "a test file under a directory source reads"],
    [["grammar/test/grammar.test.ts"], /in no package the Test Suite workflow tests/, "a test file in an untested workspace"],
    [["test/tooling/check.test.mjs"], /in no package the Test Suite workflow tests/, "a root tooling check"],
    [["README.md"], /README\.md, which is not a package test file/, "a root file"],
    [["packages/skipped/test/x.test.ts"], /in no package the Test Suite workflow tests/, "a test file in a negated workspace"],
    [["packages/core/test/core.test.ts", nt.SUITE_FILE], /test-suite\.yml, which is not a package test file/, "the workflow file"],
    [[], /changes no file/, "an empty tail"],
  ]) {
    const a = affected(changed);
    assert.equal(a.narrow, false, why + " waits for the full suite");
    assert.match(a.reasons.join("; "), reason, why);
  }
  const deletion = affected(["packages/core/test/gone/only.test.ts"], nt.workspaceGraph(tree, base, ["packages/core/test/gone/only.test.ts"]));
  assert.match(deletion.reasons.join("; "), /under packages\/core\/test\/gone, which the source file packages\/core\/src\/gone\.ts reads/, "a directory that exists only in the tail's changed paths, such as one whose last file the tail deletes, still counts as read");
  const root = affected(["x/test/a.test.ts"], { workspaces: ["x"], jobs: ["x"], named: [], sourceReads: [["", "x/src/all.ts"]], readers: [] });
  assert.match(root.reasons.join("; "), /under the repository root, which the source file x\/src\/all\.ts reads/, "a source read of the repository root covers every test file");
  assert.deepEqual(nt.matrixJobs(["jobs:", "  other:", "    with: { package: packages/ghost, shard: 1, shards: 1 }", "  vitest:", "    strategy:", "      matrix:", "        include:", "          - { package: a, shard: 1, shards: 2 }", "          # a comment", "          - { package: a, shard: 2, shards: 2 }", "          - { name: small packages, package: b c, shard: 1, shards: 1 }", "    name: x", "          - { package: d, shard: 1, shards: 1 }"].join("\n")), [{ name: undefined, packages: ["a"], shard: 1, shards: 2 }, { name: undefined, packages: ["a"], shard: 2, shards: 2 }, { name: "small packages", packages: ["b", "c"], shard: 1, shards: 1 }], "the matrix is read from its include block alone, as the matrix check reads it, a named entry running several packages");
  {
    put(nt.SUITE_FILE, matrix([["app", 1, 1], ["packages/core", 1, 1], ["packages/scan", 1, 1], ["packages/ui", 1, 2], ["packages/ui", 2, 2]]).replace("        include:\n", "        include:\n          - { name: small packages, package: packages/plain packages/util, shard: 1, shards: 1 }\n"));
    git("commit", "-q", "-am", "group plain and util");
    const grouped = nt.workspaceGraph(tree, git("rev-parse", "HEAD"));
    assert.deepEqual([grouped.jobs, grouped.jobNames, grouped.jobPackages["small packages"]], [["app", "packages/core", "packages/plain", "packages/scan", "packages/ui", "packages/util"], ["app", "packages/core", "packages/scan", "packages/ui (1/2)", "packages/ui (2/2)", "small packages"], ["packages/plain", "packages/util"]], "a named matrix entry is one job covering each of its packages");
    git("reset", "-q", "--hard", "HEAD~1");
  }

  put("packages/core/test/core.test.ts", "import { core } from \"../src/core\";\nconsole.log(core);\n");
  git("commit", "-q", "-am", "test: tail");
  const head = git("rev-parse", "HEAD");
  const read = nt.readNarrow({ tree, from: base, head, basisRun: (sha) => { assert.equal(sha, base); return { run: 7, jobs: [{ name: "app", conclusion: "success" }] }; }, requiredChecks: () => [] });
  assert.deepEqual([read.affected.narrow, read.affected.packages, read.basis.sha, read.basis.run, read.required], [true, ["packages/core", "packages/scan", "packages/ui", "packages/util"], base, 7, []], "the tail is read from the git diff of its range");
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
  const ciJobs = ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui", "packages/util"];
  const ciJobNames = ["app", "packages/core", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui (1/2)", "packages/ui (2/2)", "packages/util"];
  const ciGraph = { jobs: ciJobs, jobNames: ciJobNames, jobPackages: Object.fromEntries(ciJobNames.map((n) => [n, [n.replace(/ \(\d+\/\d+\)$/, "")]])) };
  const basisJobs = ["app", "packages/dotted", "packages/fixtures", "packages/slash", "packages/ui (1/2)", "packages/ui (2/2)", "packages/util", "Luau corpus gate", "changes / detect", "test-suite"].map(ok);
  const narrow = (packages, jobs = basisJobs, more = {}) => ({ from: base, head, graph: ciGraph, affected: Array.isArray(packages) ? { narrow: true, reasons: [], packages } : packages, basis: { sha: base, run: 7, jobs }, required: [], ...more });
  const headChecks = [suite("changes / detect", "SUCCESS"), suite("Luau corpus gate", "SUCCESS"), suite("packages/core", "SUCCESS"), suite("packages/ui (1/2)", "IN_PROGRESS"), suite("app", "QUEUED"), suite(nt.SUITE_GATE, "PENDING"), { name: "hook-tests", workflow: "Hook Tests", state: "SUCCESS" }];
  const testTail = ["packages/core"];
  const passed = nt.narrowCi({ checks: headChecks, narrow: narrow(testTail) });
  assert.deepEqual([passed.applies, passed.packages, passed.basisRun, passed.tolerated], [true, ["packages/core"], 7, ["Test Suite / app", "Test Suite / packages/ui (1/2)", "Test Suite / test-suite"]], passed.reasons.join("; "));
  assert.deepEqual(passed.waived.map((w) => w.state), ["QUEUED", "IN_PROGRESS", "PENDING"], "the waived checks keep their states");
  const noGate = nt.narrowCi({ checks: headChecks.filter((c) => c.name !== nt.SUITE_GATE), narrow: narrow(testTail) });
  assert.deepEqual([noGate.applies, noGate.waived.at(-1)], [true, { label: "Test Suite / test-suite", state: "NOT_STARTED" }], "the aggregate gate job, which GitHub creates only after every package job ends, may be absent: " + noGate.reasons.join("; "));
  assert.match(nt.narrowCi({ checks: headChecks.filter((c) => c.name !== nt.SUITE_GATE), required: [nt.SUITE_GATE], narrow: narrow(testTail) }).reasons.join("; "), /required check test-suite has not run on the head/, "an absent gate protection requires still holds the merge");
  assert.match(nt.narrowText(passed), /^the unreviewed tail changes only package test files: it affects packages\/core, whose Test Suite jobs passed on the head; every other package's jobs passed on the head or in Test Suite run 7 on .[0-9a-f]{40}.; not yet passed on the head: Test Suite \/ app \(QUEUED\), Test Suite \/ packages\/ui \(1\/2\) \(IN_PROGRESS\), Test Suite \/ test-suite \(PENDING\)$/);
  const several = nt.narrowCi({ checks: [...headChecks, suite("packages/util", "SUCCESS")], narrow: narrow(["app", "packages/core", "packages/util"]) });
  assert.deepEqual([several.applies, several.reasons], [false, ["affected package job Test Suite / app is pending on the head"]], "every affected package's jobs must pass, readers included");
  const severalGreen = nt.narrowCi({ checks: [...headChecks.filter((c) => c.name !== "app"), suite("app", "SUCCESS"), suite("packages/util", "SUCCESS")], narrow: narrow(["app", "packages/core", "packages/util"]) });
  assert.deepEqual([severalGreen.applies, severalGreen.packages], [true, ["app", "packages/core", "packages/util"]], "a tail affecting several packages merges once each of them passed: " + severalGreen.reasons.join("; "));
  const uiTail = ["packages/ui"];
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
    ["a tail touching anything else", { narrow: narrow(affected(["packages/core/test/core.test.ts", "README.md"])) }, /README\.md, which is not a package test file/],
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
  {
    const groupGraph = { jobs: ["packages/core", "packages/plain", "packages/ui"], jobNames: ["packages/ui", "small packages"], jobPackages: { "packages/ui": ["packages/ui"], "small packages": ["packages/core", "packages/plain"] } };
    const groupNarrow = (packages) => ({ from: base, head, graph: groupGraph, affected: { narrow: true, reasons: [], packages }, basis: { sha: base, run: 7, jobs: [ok("packages/ui"), ok("small packages")] }, required: [] });
    const groupChecks = [suite("small packages", "IN_PROGRESS"), suite("packages/ui", "QUEUED")];
    assert.match(nt.narrowCi({ checks: groupChecks, narrow: groupNarrow(["packages/core"]) }).reasons.join("; "), /affected package job Test Suite \/ small packages is pending on the head/, "a grouped job holding an affected package must pass, though it also runs unaffected ones");
    const groupPassed = nt.narrowCi({ checks: [suite("small packages", "SUCCESS"), suite("packages/ui", "QUEUED")], narrow: groupNarrow(["packages/core"]) });
    assert.deepEqual([groupPassed.applies, groupPassed.tolerated], [true, ["Test Suite / packages/ui", "Test Suite / test-suite"]], groupPassed.reasons.join("; "));
  }
  console.log("narrow-tail: the test-only rule, its refusals, the basis run, protection and the narrow CI rule hold");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
