import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";
import { parse } from "yaml";
import { relevantFiles } from "../../.github/scripts/changed-paths.mjs";
import { bundleOptions } from "../../scripts/bench/benchLauncher.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPTS = path.join(ROOT, "packages", "sparkdown", "scripts");
const { pull_request: pullRequest, push } = parse(fs.readFileSync(path.join(ROOT, ".github", "workflows", "rust.yml"), "utf8")).on;

const { metafile } = await esbuild.build({
  ...bundleOptions(),
  entryPoints: [path.join(SCRIPTS, "packCorpus.mjs"), path.join(SCRIPTS, "corpusBuild.ts")],
  outdir: path.join(ROOT, "unwritten"),
  absWorkingDir: ROOT,
  metafile: true,
  write: false,
});
const inputs = Object.keys(metafile.inputs).filter((file) => !file.split("/").includes("node_modules"));
const packages = new Set(inputs.map((file) => /^packages\/[^/]+\//.exec(file)?.[0]).filter(Boolean));
const settings = [...packages].flatMap((folder) => [`${folder}package.json`, `${folder}tsconfig.json`]).filter((file) => fs.existsSync(path.join(ROOT, file)));
const needed = [...inputs, ...settings, "package-lock.json"];

const unmatched = (paths) => {
  const matched = new Set(relevantFiles(needed, paths));
  return needed.filter((file) => !matched.has(file));
};

test("the Rust workflow's paths match every file the corpus programs are packed from", () => {
  assert.deepEqual(unmatched(pullRequest.paths), []);
});

test("pull requests and pushes to main share one list", () => {
  assert.deepEqual(push.branches, ["main"]);
  assert.deepEqual(push.paths, pullRequest.paths);
});

for (const [folder, file] of [
  ["packages/sparkdown/src/compiler/**", "packages/sparkdown/src/compiler/SparkdownCompiler.ts"],
  ["packages/sparkdown/language/**", "packages/sparkdown/language/sparkdown.language-grammar.json"],
]) {
  test(`without ${folder}, ${file} is reported`, () => {
    assert.ok(pullRequest.paths.includes(folder));
    assert.ok(unmatched(pullRequest.paths.filter((pattern) => pattern !== folder)).includes(file));
  });
}
