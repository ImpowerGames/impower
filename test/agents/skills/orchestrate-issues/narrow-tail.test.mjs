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

try {
  git("init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["core.autocrlf", "false"]]) git("config", k, v);
  put("package.json", JSON.stringify({ workspaces: ["packages/*", "!packages/skipped", "app", "app/webview", "grammar"] }));
  pkg("packages/core", "@x/core");
  pkg("packages/ui", "@x/ui", { "@x/core": "*" });
  pkg("packages/util", "@x/util");
  pkg("packages/skipped", "@x/skipped");
  pkg("app", "app", { "@x/ui": "*" });
  pkg("app/webview", "webview");
  pkg("grammar", "@x/grammar");
  put("packages/core/src/core.ts", "export const core = 1;\n");
  put("packages/core/test/helper.ts", "export const helper = 1;\n");
  put("packages/core/test/core.test.ts", "import { core } from \"../src/core\";\n");
  put("packages/ui/src/ui.ts", "import { core } from \"@x/core\";\n");
  put("packages/util/src/util.ts", "export const util = 1;\n");
  put("app/src/main.ts", "import { util } from \"../../packages/util/src/util\";\nimport { ui } from \"@x/ui\";\n");
  put("app/webview/src/view.ts", "export const view = 1;\n");
  put("grammar/src/grammar.yaml", "name: x\n");
  put("README.md", "root\n");
  put(nt.SUITE_FILE, ["jobs:", "  vitest:", "    strategy:", "      matrix:", "        include:", "          - { package: app, shard: 1, shards: 1 }", "          - { package: packages/core, shard: 1, shards: 1 }", "          - { package: packages/ui, shard: 1, shards: 2 }", "          - { package: packages/ui, shard: 2, shards: 2 }", "          - { package: packages/util, shard: 1, shards: 1 }", ""].join("\n"));
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");
  const tree = nt.treeReader(tmp);
  const graph = nt.workspaceGraph(tree, base);
  assert.deepEqual(graph.workspaces, ["app", "app/webview", "grammar", "packages/core", "packages/ui", "packages/util"], "workspaces expand globs, drop negations and need a package.json");
  assert.deepEqual(graph.jobs, ["app", "packages/core", "packages/ui", "packages/util"], "the packages the Test Suite tests come from its matrix");
  assert.deepEqual(graph.edges, [["packages/core", "packages/ui"], ["packages/ui", "app"], ["packages/util", "app"]], "edges come from declared dependencies and from relative paths into another workspace");

  const affected = (files) => nt.affectedPackages(files, graph);
  const testOnly = affected(["packages/core/test/core.test.ts"]);
  assert.deepEqual([testOnly.narrow, testOnly.testOnly, testOnly.packages], [true, true, ["packages/core"]], "a test file affects only its own package");
  assert.deepEqual(affected(["packages/core/src/core.ts"]).packages, ["app", "packages/core", "packages/ui"], "a source change affects every package that depends on it, transitively");
  assert.deepEqual(affected(["packages/core/test/helper.ts"]).packages, ["app", "packages/core", "packages/ui"], "a test helper is not a test file: other packages may import it");
  assert.deepEqual(affected(["packages/util/src/util.ts"]).packages, ["app", "packages/util"], "a package reached by a relative path counts its referrer as a dependent");
  assert.deepEqual([affected(["app/webview/src/view.ts"]).narrow, affected(["app/webview/src/view.ts"]).packages], [true, ["app"]], "a nested workspace is tested by its enclosing package");
  for (const [files, reason] of [[["README.md"], /README\.md, outside every workspace package/], [["packages/skipped/x.ts"], /outside every workspace package/], [["grammar/src/grammar.yaml"], /in no package the Test Suite workflow tests/], [["packages/core/src/core.ts", nt.SUITE_FILE], /test-suite\.yml, outside every workspace package/], [[], /changes no file/]]) {
    const a = affected(files);
    assert.equal(a.narrow, false, `${files.join(", ")} is not narrow`);
    assert.match(a.reasons.join("; "), reason);
  }

  put("packages/core/test/core.test.ts", "import { core } from \"../src/core\";\nconsole.log(core);\n");
  git("commit", "-q", "-am", "test: tail");
  const head = git("rev-parse", "HEAD");
  const read = nt.readNarrow({ tree, from: base, head, basisJobs: (sha) => { assert.equal(sha, base); return [{ name: "app", conclusion: "success" }]; } });
  assert.deepEqual([read.affected.packages, read.affected.testOnly, read.basis.sha], [["packages/core"], true, base], "the tail is read from the git diff of its range");
  assert.match(nt.readNarrow({ tree, from: base, head, basisJobs: () => { throw new Error("HTTP 502"); } }).basis, /could not be read: HTTP 502/);
  assert.match(nt.readNarrow({ tree, from: "0".repeat(40), head, basisJobs: () => [] }).error, /could not be read/);

  const suite = (name, state) => ({ name, workflow: nt.SUITE_WORKFLOW, state });
  const passedBasis = ["app", "packages/ui (1/2)", "packages/ui (2/2)", "packages/util"].map((name) => ({ name, conclusion: "success" }));
  const narrow = (files, jobs = passedBasis) => ({ from: base, head, graph, affected: affected(files), basis: { sha: base, jobs } });
  const headChecks = [suite("changes / detect", "SUCCESS"), suite("packages/core", "SUCCESS"), suite("packages/ui (1/2)", "IN_PROGRESS"), suite("app", "QUEUED"), suite(nt.SUITE_GATE, "PENDING"), { name: "hook-tests", workflow: "Hook Tests", state: "SUCCESS" }];
  const ok = nt.narrowCi({ checks: headChecks, narrow: narrow(["packages/core/test/core.test.ts"]) });
  assert.deepEqual([ok.applies, ok.packages, ok.testOnly, ok.tolerated], [true, ["packages/core"], true, ["Test Suite / app", "Test Suite / packages/ui (1/2)", "Test Suite / test-suite"]], ok.reasons.join("; "));
  const named = nt.narrowCi({ checks: [...headChecks, suite("packages/util", "SUCCESS")], narrow: narrow(["packages/util/src/util.ts"]) });
  assert.deepEqual([named.applies, named.reasons], [false, ["affected package job Test Suite / app is pending on the head"]], "a package change waits for its dependents");
  const namedGreen = nt.narrowCi({ checks: [...headChecks.filter((c) => c.name !== "app"), suite("app", "SUCCESS"), suite("packages/util", "SUCCESS")], narrow: narrow(["packages/util/src/util.ts"]) });
  assert.deepEqual([namedGreen.applies, namedGreen.packages, namedGreen.testOnly], [true, ["app", "packages/util"], false], `a tail confined to named packages merges on their results: ${namedGreen.reasons.join("; ")}`);
  for (const [why, input, reason] of [
    ["an affected package that has not passed", { checks: headChecks.map((c) => (c.name === "packages/core" ? suite("packages/core", "IN_PROGRESS") : c)) }, /affected package job Test Suite \/ packages\/core is pending/],
    ["an affected package that never ran", { checks: headChecks.filter((c) => c.name !== "packages/core") }, /no Test Suite job of affected package packages\/core has run/],
    ["an unaffected package that never passed on the basis", { narrow: narrow(["packages/core/test/core.test.ts"], passedBasis.filter((j) => j.name !== "app")) }, /unaffected package job app has not passed on the head or on/],
    ["an unaffected package that failed on the head", { checks: headChecks.map((c) => (c.name === "app" ? suite("app", "FAILURE") : c)) }, /Test Suite \/ app failed on the head/],
    ["a skipped basis job", { narrow: narrow(["packages/core/test/core.test.ts"], passedBasis.map((j) => (j.name === "app" ? { ...j, conclusion: "skipped" } : j))) }, /unaffected package job app has not passed/],
    ["a required test-suite gate", { required: [nt.SUITE_GATE] }, /Test Suite \/ test-suite is pending on the head; only package jobs and the test-suite gate may be pending/],
    ["another Test Suite job pending", { checks: [...headChecks, suite("Luau corpus gate", "IN_PROGRESS")] }, /Luau corpus gate is pending on the head/],
    ["another workflow pending", { checks: [...headChecks, { name: "typecheck", workflow: "Typecheck", state: "IN_PROGRESS" }] }, /Typecheck \/ typecheck is pending on the head/],
    ["a tail touching anything else", { narrow: narrow(["packages/core/test/core.test.ts", "README.md"]) }, /README\.md, outside every workspace package/],
    ["an unread basis", { narrow: { ...narrow(["packages/core/test/core.test.ts"]), basis: "the Test Suite jobs could not be read" } }, /could not be read/],
    ["no tail read", { narrow: null }, /no accepted unreviewed tail was read/],
  ]) {
    const r = nt.narrowCi({ checks: headChecks, narrow: narrow(["packages/core/test/core.test.ts"]), ...input });
    assert.equal(r.applies, false, `${why} waits for the full suite`);
    assert.deepEqual(r.tolerated, [], why);
    assert.match(r.reasons.join("; "), reason, why);
  }
  assert.equal(nt.jobPackage("packages/ui (2/2)", graph.jobs), "packages/ui");
  assert.equal(nt.jobPackage("Luau corpus gate", graph.jobs), null);
  console.log("narrow-tail: affected packages, dependents and the narrow CI rule hold");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
